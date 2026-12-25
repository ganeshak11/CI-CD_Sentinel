jest.mock('./graphService');
jest.mock('./notificationService');
jest.mock('./logFetchJob');
jest.mock('./redisClient', () => ({ redis: {} }));
jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn() } }));

import axios from 'axios';
import * as graphService from './graphService';
import * as notificationService from './notificationService';
import { fetchLogs } from './logFetchJob';
import { handleWorkflowRun } from './webhookService';

const graph = jest.mocked(graphService);
const notify = jest.mocked(notificationService);
const logs = jest.mocked(fetchLogs);

const payload = (conclusion: string) => ({
  repository: { full_name: 'acme/api', html_url: 'https://github.com/acme/api' },
  workflow_run: {
    id: 42, name: 'Deploy', head_branch: 'main', head_sha: 'sha-1', status: 'completed', conclusion,
    actor: { login: 'alice' }, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:05:00Z',
  },
});

/** Let the fire-and-forget RCA pipeline finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('handleWorkflowRun', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(console, 'log').mockImplementation();
    jest.spyOn(console, 'error').mockImplementation();

    graph.findServicesByRepo.mockResolvedValue([{
      id: 'svc-1', name: 'api', repoUrl: 'acme/api', healthEndpoint: '', environment: 'production',
      pathFilter: '', rollbackStrategy: 'rerun', createdAt: '',
    }]);
    graph.createDeployment.mockImplementation(async (input) => ({
      ...input, id: `dep-${input.workflowRunId}`, completedAt: input.completedAt ?? null, duration: 300,
    }));
    graph.replaceErrorPatterns.mockResolvedValue();
    graph.getRiskHistory.mockResolvedValue({ deployments: 0, recentFailure: false, fragileFiles: [] });
    notify.sendDeploymentAlert.mockResolvedValue();
    notify.sendDeploymentFailureEmail.mockResolvedValue();
    logs.mockResolvedValue('Error: Cannot find module "x"');
    (axios.get as jest.Mock).mockResolvedValue({
      data: {
        files: [
          { filename: 'new.ts', status: 'added', additions: 3, deletions: 1 },
          { filename: 'old.ts', status: 'removed' },
          { filename: 'moved.ts', status: 'renamed' },
        ],
      },
    });
  });

  it('stores errors on the deployment of the failed run, not the newest one', async () => {
    await handleWorkflowRun(payload('failure'));
    await settle();

    expect(graph.getDeployments).not.toHaveBeenCalled();
    expect(graph.replaceErrorPatterns).toHaveBeenCalledTimes(1);
    expect(graph.replaceErrorPatterns).toHaveBeenCalledWith('dep-42', [
      expect.objectContaining({ type: 'build_failure' }),
    ]);
  });

  it('records how each file changed', async () => {
    await handleWorkflowRun(payload('failure'));
    await settle();

    expect(graph.createFileChange.mock.calls).toEqual([
      ['sha-1', 'new.ts', 'added', { additions: 3, deletions: 1 }],
      ['sha-1', 'old.ts', 'deleted', {}],
      ['sha-1', 'moved.ts', 'modified', {}],
    ]);
  });

  it('still succeeds when the logs cannot be fetched', async () => {
    logs.mockRejectedValue(new Error('404'));

    await expect(handleWorkflowRun(payload('failure'))).resolves.toHaveProperty('message');
    await settle();

    expect(graph.replaceErrorPatterns).not.toHaveBeenCalled();
    expect(graph.createFileChange).toHaveBeenCalled();
  });

  it('clears old errors when a re-run passes', async () => {
    await handleWorkflowRun(payload('success'));

    expect(graph.replaceErrorPatterns).toHaveBeenCalledWith('dep-42', []);
    expect(logs).not.toHaveBeenCalled();
    expect(notify.sendDeploymentAlert).not.toHaveBeenCalled();
  });

  const statuses = () =>
    graph.updateDeployment.mock.calls.filter(([, p]) => 'rcaStatus' in p).map(([, p]) => p.rcaStatus);

  it('tracks the RCA status', async () => {
    await handleWorkflowRun(payload('failure'));
    expect(statuses()).toEqual(['pending']);
    await settle();
    expect(statuses()).toEqual(['pending', 'complete']);

    graph.updateDeployment.mockClear();
    logs.mockRejectedValue(new Error('404'));
    await handleWorkflowRun(payload('failure'));
    await settle();
    expect(statuses()).toEqual(['pending', 'unavailable']);
  });

  it('scores the risk of successful deployments too, but not without the file list', async () => {
    await handleWorkflowRun(payload('success'));
    await settle();
    const risk = ['dep-42', expect.objectContaining({ riskLevel: 'low', riskMethod: 'heuristic' })];
    expect(graph.updateDeployment.mock.calls).toContainEqual(risk);

    graph.updateDeployment.mockClear();
    (axios.get as jest.Mock).mockRejectedValue(new Error('rate limit'));
    await handleWorkflowRun(payload('success'));
    await settle();
    expect(graph.updateDeployment.mock.calls).not.toContainEqual(risk);
  });
});
