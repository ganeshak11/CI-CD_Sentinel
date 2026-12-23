/**
 * Runs the rollback queries against a real Neo4j; mocks cannot catch a wrong
 * relationship name or direction. Skipped unless RUN_NEO4J_TESTS=1:
 *   RUN_NEO4J_TESTS=1 npx jest rollbackQueries
 * Everything it creates is deleted again.
 */
import { driver, executeQuery } from '../db/index';
import * as graph from './graphService';
import { DeploymentConclusion } from '../types/deployment.types';

const describeDb = process.env.RUN_NEO4J_TESTS === '1' ? describe : describe.skip;

describeDb('rollback queries (Neo4j)', () => {
  const suffix = `rollback-test-${Date.now()}`;
  let serviceId: string;
  let dependentId: string;
  let run = Date.now();

  const deploy = (hour: number, conclusion: DeploymentConclusion, over = {}) =>
    graph.createDeployment({
      workflowRunId: run++,
      workflowName: 'Deploy',
      branch: 'main',
      status: conclusion ? 'completed' : 'in_progress',
      conclusion,
      triggeredBy: 'test',
      startedAt: `2026-01-01T${String(hour).padStart(2, '0')}:00:00Z`,
      completedAt: conclusion ? `2026-01-01T${String(hour).padStart(2, '0')}:05:00Z` : null,
      serviceId,
      commitSha: 'abc',
      ...over,
    });

  beforeEach(async () => {
    const base = { repoUrl: 'acme/api', healthEndpoint: 'http://localhost/health' };
    serviceId = (await graph.createService({ ...base, name: `api-${suffix}` })).id;
    dependentId = (await graph.createService({
      ...base, name: `web-${suffix}`, dependencies: [`api-${suffix}`],
    })).id;
  });

  afterEach(() =>
    executeQuery(
      `MATCH (s:Service) WHERE s.id IN $ids
       OPTIONAL MATCH (d:Deployment)-[:DEPLOYED_TO]->(s)
       OPTIONAL MATCH (d)-[:TRIGGERED_ROLLBACK]->(r:Rollback)
       DETACH DELETE r, d, s`,
      { ids: [serviceId, dependentId] }
    )
  );

  afterAll(() => driver.close());

  it('targets the success before the current deployment, even if that one succeeded too', async () => {
    const good = await deploy(1, 'success');
    await deploy(2, 'failure');
    await deploy(3, 'success', { branch: 'feature/x' });
    await deploy(4, 'success', { workflowName: 'Lint' });
    const bad = await deploy(5, 'success');
    await deploy(6, 'cancelled');
    await deploy(7, null);

    expect((await graph.getCurrentDeployment(serviceId))?.id).toBe(bad.id);
    expect((await graph.getRollbackTarget(bad.id))?.id).toBe(good.id);
    expect(await graph.getRollbackTarget(good.id)).toBeNull();
  });

  it('blocks during the cooldown, then only for the deployment already rolled back', async () => {
    const good = await deploy(1, 'success');
    const bad = await deploy(2, 'success');
    const input = {
      deploymentId: bad.id, targetDeploymentId: good.id,
      trigger: 'automatic' as const, strategy: 'rerun' as const,
    };
    const past = '2000-01-01T00:00:00.000Z';
    const future = '2100-01-01T00:00:00.000Z';

    expect(await graph.getBlockingRollback(serviceId, bad.id, past)).toBeNull();

    const failed = await graph.createRollback({ ...input, status: 'failed' });
    expect((await graph.getBlockingRollback(serviceId, bad.id, past))?.id).toBe(failed.id);
    expect(await graph.getBlockingRollback(serviceId, bad.id, future)).toBeNull();

    const triggered = await graph.createRollback({ ...input, status: 'triggered' });
    expect(triggered).toMatchObject({ ...input, status: 'triggered' });
    expect((await graph.getBlockingRollback(serviceId, bad.id, future))?.id).toBe(triggered.id);
    expect(await graph.getBlockingRollback(serviceId, good.id, future)).toBeNull();
  });

  it('finds services that depend on this one', async () => {
    expect((await graph.getDependentServices(serviceId)).map((s) => s.id)).toEqual([dependentId]);
  });
});
