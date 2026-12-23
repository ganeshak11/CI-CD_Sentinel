jest.mock('./graphService');
jest.mock('./notificationService');
jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));

import axios from 'axios';
import * as graphService from './graphService';
import * as notificationService from './notificationService';
import {
  AUTO_ROLLBACK_COOLDOWN_MS,
  getRollbackPreview,
  triggerAutoRollback,
  triggerManualRollback,
  triggerRedeploy,
} from './rollbackService';

const graph = jest.mocked(graphService);
const notify = jest.mocked(notificationService);
const post = axios.post as jest.Mock;
const get = axios.get as jest.Mock;

const service = {
  id: 'svc-1',
  name: 'api-service',
  repoUrl: 'acme/api-service',
  healthEndpoint: 'https://example.com/health',
  environment: 'production',
  pathFilter: '',
  rollbackStrategy: 'rerun' as const,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const deployment = (id: string, workflowRunId: number, completedAt: string) => ({
  id,
  workflowRunId,
  serviceId: 'svc-1',
  branch: 'main',
  workflowName: 'CI/CD',
  status: 'completed' as const,
  conclusion: 'success' as const,
  triggeredBy: 'alice',
  startedAt: completedAt,
  completedAt,
  duration: 300,
  commit: null,
});

const target = deployment('dep-good', 100, '2026-01-01T00:00:00.000Z');
const failing = deployment('dep-bad', 200, '2026-01-02T00:00:00.000Z');
const AFTER_DEPLOY = '2026-01-02T01:00:00.000Z';
const rerunUrl = (run: number) =>
  `https://api.github.com/repos/acme/api-service/actions/runs/${run}/rerun`;

describe('rollbackService', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(console, 'log').mockImplementation();
    jest.spyOn(console, 'warn').mockImplementation();
    jest.spyOn(console, 'error').mockImplementation();
    process.env = { ...originalEnv, GITHUB_TOKEN: 'token-123', ALERT_EMAIL: 'alerts@example.com' };

    graph.getServiceById.mockResolvedValue({ ...service, latestDeployment: null, latestHealth: null });
    graph.getDeploymentById.mockResolvedValue(failing);
    graph.getCurrentDeployment.mockResolvedValue(failing);
    graph.getRollbackTarget.mockResolvedValue(target);
    graph.getBlockingRollback.mockResolvedValue(null);
    graph.createRollback.mockImplementation(async (r) => ({ ...r, id: 'rb-1', triggeredAt: AFTER_DEPLOY }));
    post.mockResolvedValue({ status: 201 });
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe('triggerAutoRollback', () => {
    it('re-runs the target and records it against the failing deployment', async () => {
      await expect(triggerAutoRollback('svc-1', AFTER_DEPLOY)).resolves.toBe(true);

      expect(graph.getRollbackTarget).toHaveBeenCalledWith('dep-bad');
      expect(post).toHaveBeenCalledWith(rerunUrl(100), {}, expect.anything());
      expect(graph.createRollback).toHaveBeenCalledWith({
        deploymentId: 'dep-bad',
        targetDeploymentId: 'dep-good',
        trigger: 'automatic',
        strategy: 'rerun',
        status: 'triggered',
      });
    });

    it("records and announces 'failed' when GitHub rejects the call", async () => {
      post.mockRejectedValue(new Error('403'));

      await expect(triggerAutoRollback('svc-1', AFTER_DEPLOY)).resolves.toBe(false);

      const failed = expect.objectContaining({ status: 'failed' });
      expect(graph.createRollback).toHaveBeenCalledWith(failed);
      expect(notify.sendRollbackAlert).toHaveBeenCalledWith(failed, expect.anything(), target);
      expect(notify.sendRollbackEmail).toHaveBeenCalledWith(failed, expect.anything(), target, 'alerts@example.com');
    });

    it('does nothing while an earlier rollback blocks it', async () => {
      graph.getBlockingRollback.mockResolvedValue({
        id: 'rb-0', deploymentId: 'dep-bad', targetDeploymentId: 'dep-good', triggeredAt: AFTER_DEPLOY,
        trigger: 'automatic', strategy: 'rerun', status: 'triggered',
      });

      await expect(triggerAutoRollback('svc-1', AFTER_DEPLOY)).resolves.toBe(false);

      expect(post).not.toHaveBeenCalled();
      expect(graph.createRollback).not.toHaveBeenCalled();
      const since = new Date(graph.getBlockingRollback.mock.calls[0][2]).getTime();
      expect(Math.abs(Date.now() - AUTO_ROLLBACK_COOLDOWN_MS - since)).toBeLessThan(5000);
    });

    it('ignores unhealthy checks from before the current deployment finished', async () => {
      await expect(triggerAutoRollback('svc-1', '2026-01-01T23:58:00.000Z')).resolves.toBe(false);
      expect(post).not.toHaveBeenCalled();
    });

    it('skips when there is no earlier healthy deployment', async () => {
      graph.getRollbackTarget.mockResolvedValue(null);
      await expect(triggerAutoRollback('svc-1', AFTER_DEPLOY)).resolves.toBe(false);
      expect(post).not.toHaveBeenCalled();
      expect(graph.createRollback).not.toHaveBeenCalled();
    });

    it('never throws into the health worker', async () => {
      graph.getServiceById.mockRejectedValue(new Error('db down'));
      await expect(triggerAutoRollback('svc-1', AFTER_DEPLOY)).resolves.toBe(false);
    });
  });

  describe('triggerManualRollback', () => {
    it('ignores the cooldown', async () => {
      await expect(triggerManualRollback('dep-bad')).resolves.toMatchObject({
        deploymentId: 'dep-bad', targetDeploymentId: 'dep-good', trigger: 'manual', status: 'triggered',
      });
      expect(graph.getBlockingRollback).not.toHaveBeenCalled();
    });

    it('dispatches the workflow with the commit to restore', async () => {
      graph.getServiceById.mockResolvedValue({
        ...service, rollbackStrategy: 'workflow_dispatch', latestDeployment: null, latestHealth: null,
      });
      get.mockResolvedValue({ data: { workflow_id: 7, head_branch: 'main', head_sha: 'good-sha' } });

      await expect(triggerManualRollback('dep-bad')).resolves.toMatchObject({
        strategy: 'workflow_dispatch', status: 'triggered',
      });

      const actions = 'https://api.github.com/repos/acme/api-service/actions';
      expect(get).toHaveBeenCalledWith(`${actions}/runs/100`, expect.anything());
      expect(post).toHaveBeenCalledTimes(1);
      expect(post).toHaveBeenCalledWith(
        `${actions}/workflows/7/dispatches`,
        { ref: 'main', inputs: { rollback_sha: 'good-sha' } },
        expect.anything()
      );
    });

    it('rejects with 404 for an unknown deployment and 409 without a target', async () => {
      graph.getRollbackTarget.mockResolvedValue(null);
      await expect(triggerManualRollback('dep-bad')).rejects.toMatchObject({ statusCode: 409 });
      graph.getDeploymentById.mockResolvedValue(null);
      await expect(triggerManualRollback('nope')).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it('previews the target, dependents and risk', async () => {
    graph.getDependentServices.mockResolvedValue([service]);
    graph.getDeployments.mockResolvedValue([failing, { ...failing, conclusion: 'failure' }, target]);

    await expect(getRollbackPreview('dep-bad')).resolves.toMatchObject({
      targetDeployment: { id: 'dep-good' }, dependentServices: [{ id: 'svc-1' }], riskLevel: 'medium',
    });
  });

  describe('triggerRedeploy', () => {
    it('re-runs the same workflow run without recording a rollback', async () => {
      await expect(triggerRedeploy('dep-bad')).resolves.toMatchObject({
        deploymentId: 'dep-bad', status: 'triggered',
      });
      expect(post).toHaveBeenCalledWith(rerunUrl(200), {}, expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer token-123' }),
      }));
      expect(graph.createRollback).not.toHaveBeenCalled();
    });

    it('rejects with 502 when GitHub rejects the call', async () => {
      post.mockRejectedValue(new Error('403'));
      await expect(triggerRedeploy('dep-bad')).rejects.toMatchObject({ statusCode: 502 });
    });
  });
});
