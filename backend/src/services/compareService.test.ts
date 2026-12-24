jest.mock('./graphService');
jest.mock('./github.service');
jest.mock('./notificationService');
import * as graphService from './graphService';
import * as github from './github.service';
import { compareDeployments } from './compareService';

const graph = jest.mocked(graphService);
const compareCommits = jest.mocked(github.compareCommits);
const rca = (id: string, errors: object[], serviceId = 's') => ({
  deployment: { id, serviceId }, commit: { sha: `sha-${id}` }, changedFiles: [], errorPatterns: errors,
}) as any;

describe('compareDeployments', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(console, 'error').mockImplementation();
    graph.getRollbackTarget.mockResolvedValue({ id: 'good' } as any);
    graph.getServiceById.mockResolvedValue({ repoUrl: 'acme/api' } as any);
    graph.getDeploymentHealth.mockResolvedValue({ checks: 1, healthyRate: 1, avgResponseMs: 50 });
    graph.getDeploymentWithRCA.mockImplementation(async (id) =>
      id === 'bad'
        ? rca('bad', [{ type: 'timeout' }, { type: 'oom_kill', relatedFiles: ['a.ts', 'unrelated.ts'] }])
        : id === 'good' ? rca('good', [{ type: 'timeout' }]) : id === 'other' ? rca('other', [], 'x') : null
    );
    compareCommits.mockResolvedValue([
      { path: 'a.ts', changeType: 'modified', patch: '@@' }, { path: 'b.ts', changeType: 'added', patch: null },
    ]);
  });

  it('diffs against the last working deployment and points at suspects', async () => {
    const result = await compareDeployments('bad', 'last-working');
    expect(compareCommits).toHaveBeenCalledWith('acme/api', 'sha-good', 'sha-bad');
    expect(result.newErrorPatterns.map((e) => e.type)).toEqual(['oom_kill']);
    expect(result.suspectFiles).toEqual(['a.ts']);
  });

  it('still answers when GitHub does not', async () => {
    compareCommits.mockRejectedValue(new Error('404'));
    await expect(compareDeployments('bad', 'good')).resolves.toMatchObject({ diff: null });
  });

  it('rejects unknown deployments, other services and a missing target', async () => {
    await expect(compareDeployments('bad', 'nope')).rejects.toMatchObject({ statusCode: 404 });
    await expect(compareDeployments('bad', 'other')).rejects.toMatchObject({ statusCode: 400 });
    graph.getRollbackTarget.mockResolvedValue(null);
    await expect(compareDeployments('bad', 'last-working')).rejects.toMatchObject({ statusCode: 404 });
  });
});
