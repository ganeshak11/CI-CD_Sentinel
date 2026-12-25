/**
 * Runs the V2 queries against a real Neo4j; mocks cannot catch a wrong
 * relationship name or direction. Skipped unless RUN_NEO4J_TESTS=1:
 *   RUN_NEO4J_TESTS=1 npx jest graphQueries
 * Everything it creates is deleted again.
 */
import { driver, executeQuery } from '../db/index';
import * as graph from './graphService';
import { DeploymentConclusion } from '../types/deployment.types';

const describeDb = process.env.RUN_NEO4J_TESTS === '1' ? describe : describe.skip;

describeDb('V2 graph queries (Neo4j)', () => {
  const suffix = `graph-test-${Date.now()}`;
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
       OPTIONAL MATCH (s)-[:HAS_HEALTH]->(h:HealthCheck)
       OPTIONAL MATCH (d:Deployment)-[:DEPLOYED_TO]->(s)
       OPTIONAL MATCH (d)-[:TRIGGERED_ROLLBACK]->(r:Rollback)
       OPTIONAL MATCH (d)-[:CAUSED_ERROR]->(e:ErrorPattern)
       OPTIONAL MATCH (d)-[:BASED_ON]->(c:Commit)
       OPTIONAL MATCH (c)-[:CHANGED_FILE]->(f:File)
       DETACH DELETE r, e, f, c, h, d, s`,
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

  it('does not roll back to a deployment that was itself rolled back', async () => {
    const good = await deploy(1, 'success');
    const bad = await deploy(2, 'success');
    await graph.createRollback({
      deploymentId: bad.id, targetDeploymentId: good.id,
      trigger: 'manual', strategy: 'rerun', status: 'triggered',
    });
    const next = await deploy(3, 'success');
    expect((await graph.getRollbackTarget(next.id))?.id).toBe(good.id);
  });

  it('does not auto-roll back a run that a workflow_dispatch rollback started', async () => {
    const good = await deploy(1, 'success');
    const bad = await deploy(2, 'success');
    const rollback = await graph.createRollback({
      deploymentId: bad.id, targetDeploymentId: good.id,
      trigger: 'automatic', strategy: 'workflow_dispatch', status: 'triggered',
    });
    const startedAt = (minutes: number) => ({
      startedAt: new Date(Date.now() + minutes * 60_000).toISOString().replace(/\.\d+Z/, 'Z'),
    });
    const dispatched = await deploy(3, 'success', startedAt(0));
    const later = await deploy(4, 'success', startedAt(60));
    const future = '2100-01-01T00:00:00.000Z';

    expect((await graph.getBlockingRollback(serviceId, dispatched.id, future))?.id).toBe(rollback.id);
    expect(await graph.getBlockingRollback(serviceId, later.id, future)).toBeNull();
  });

  it('replaces error patterns and keeps the change type per commit', async () => {
    const pattern = (message: string) => ({
      type: 'oom_kill' as const, severity: 'critical' as const, confidence: 0.9, message,
    });
    const file = `src/${suffix}.ts`;
    const [first, second] = [await deploy(1, 'failure'), await deploy(2, 'failure')];
    for (const [d, changeType] of [[first, 'added'], [second, 'deleted']] as const) {
      const sha = `${changeType}-${suffix}`;
      await graph.createCommit(
        { sha, message: 'm', author: 'a', authorEmail: 'e', timestamp: d.startedAt, repoUrl: 'r' },
        Number(d.workflowRunId)
      );
      await expect(graph.createFileChange(sha, file, changeType)).resolves.toEqual({ path: file, changeType });
    }

    await graph.replaceErrorPatterns(first.id, [pattern('one'), pattern('two')]);
    await graph.replaceErrorPatterns(first.id, [pattern('three')]);

    const rca = await graph.getDeploymentWithRCA(first.id);
    expect(rca?.errorPatterns.map((e) => e.message)).toEqual(['three']);
    expect(rca?.changedFiles).toMatchObject([{ path: file, changeType: 'added' }]);

    await graph.replaceErrorPatterns(first.id, []);
    expect((await graph.getDeploymentWithRCA(first.id))?.errorPatterns).toEqual([]);
  });

  it('reports the latest health and deployment, also for a service never deployed', async () => {
    await graph.createHealthCheck(serviceId, 'unhealthy', 500, 10, 'HTTP 500');
    await new Promise((resolve) => setTimeout(resolve, 5));
    await graph.createHealthCheck(serviceId, 'healthy', 200, 10, null);
    const undeployed = await graph.getServiceById(serviceId);
    expect(undeployed).toMatchObject({ latestDeployment: null, latestHealth: { status: 'healthy' } });

    await deploy(1, 'success');
    const newest = await deploy(2, 'failure');
    const listed = (await graph.getAllServices()).find((s) => s.id === serviceId);
    expect(listed).toMatchObject({ latestDeployment: { id: newest.id }, latestHealth: { status: 'healthy' } });
  });

  it('feeds the risk score from the history of the service', async () => {
    const file = `src/${suffix}-risk.ts`;
    for (let i = 1; i <= 3; i++) {
      const d = await deploy(i, 'failure');
      const sha = `risk-${i}-${suffix}`;
      await graph.createCommit(
        { sha, message: 'm', author: 'a', authorEmail: 'e', timestamp: d.startedAt, repoUrl: 'r' }, Number(d.workflowRunId)
      );
      await graph.createFileChange(sha, file, 'modified', { additions: 5, deletions: 2 });
    }
    const current = await deploy(9, 'success');
    expect(await graph.getRiskHistory(current, [file, 'unknown.ts'])).toEqual({
      deployments: 3, recentFailure: true, fragileFiles: [file],
    });
    await graph.updateDeployment(current.id, { riskScore: 0.4, riskFactors: ['x'], rcaStatus: null });
    expect(await graph.getDeploymentById(current.id)).toMatchObject({ riskScore: 0.4, riskFactors: ['x'] });
    expect((await graph.getDeployments(serviceId, 10, 0, true)).map((d) => d.conclusion)).toEqual(Array(3).fill('failure'));
  });

  it('summarizes health since a point in time and per deployment', async () => {
    const d = await deploy(1, 'success');
    await graph.createHealthCheck(serviceId, 'healthy', 200, 100, null);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const since = new Date().toISOString();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await graph.createHealthCheck(serviceId, 'degraded', 200, 900, null);
    expect(await graph.getHealthSince(serviceId, since)).toMatchObject({ total: 1, healthy: 0, statusBefore: 'healthy' });
    expect(await graph.getDeploymentHealth(d.id)).toEqual({ checks: 2, healthyRate: 0.5, avgResponseMs: 500 });
    expect(await graph.getDeploymentHealth('nope')).toEqual({ checks: 0, healthyRate: null, avgResponseMs: null });
  });

  it('flags manual intervention once, and links rollbacks to their target', async () => {
    const [good, bad] = [await deploy(1, 'success'), await deploy(2, 'failure')];
    expect(await graph.setIntervention(serviceId, bad.id)).toBe(true);
    expect(await graph.setIntervention(serviceId, bad.id)).toBe(false);
    expect(await graph.setIntervention(serviceId, null)).toBe(true);

    await graph.createRollback({
      deploymentId: bad.id, targetDeploymentId: good.id, trigger: 'manual', strategy: 'rerun', status: 'triggered', reason: 'why',
    });
    const { records } = await executeQuery(
      'MATCH (d:Deployment { id: $id })-[:TRIGGERED_ROLLBACK]->(r)-[:ROLLED_BACK_TO]->(t) RETURN t.id AS target, d.rolledBackAt AS at, r.reason AS reason',
      { id: bad.id }
    );
    expect(records[0].toObject()).toEqual({ target: good.id, at: expect.any(String), reason: 'why' });
  });

  it('links errors to the files they mention', async () => {
    const d = await deploy(1, 'failure');
    const sha = `rel-${suffix}`;
    const file = `src/${suffix}-rel.ts`;
    await graph.createCommit({ sha, message: 'm', author: 'a', authorEmail: 'e', timestamp: '', repoUrl: 'r' }, Number(d.workflowRunId));
    await graph.createFileChange(sha, file, 'modified', { additions: 3, deletions: 1 });
    const base = { message: 'm', severity: 'info' as const };
    await graph.replaceErrorPatterns(d.id, [
      { ...base, type: 'timeout', confidence: 0.6 },
      { ...base, type: 'network_error', confidence: 0.9, count: 4, relatedFiles: [file] },
    ]);
    const rca = await graph.getDeploymentWithRCA(d.id);
    expect(rca?.errorPatterns).toMatchObject([
      { type: 'network_error', count: 4, relatedFiles: [file] }, { type: 'timeout', count: 1, relatedFiles: [] },
    ]);
    expect(rca?.changedFiles).toEqual([{ path: file, changeType: 'modified', additions: 3, deletions: 1 }]);
  });

  it('measures only the latest attempt of a re-run', async () => {
    const over = { workflowRunId: run++, completedAt: '2026-01-01T03:00:30Z' };
    const d = await deploy(1, 'success', { ...over, attemptStartedAt: '2026-01-01T03:00:00Z' });
    expect(d).toMatchObject({ duration: 30, startedAt: '2026-01-01T01:00:00Z' });
  });

  it('gives a rollback claim to only one of many at once', async () => {
    const claims = await Promise.all(Array.from({ length: 10 }, () => graph.claimRollback(serviceId)));
    const won = claims.filter(Boolean);
    expect(won).toHaveLength(1);
    await graph.releaseRollback(serviceId, 'someone else');
    expect(await graph.claimRollback(serviceId)).toBeNull();
    await graph.releaseRollback(serviceId, won[0]!);
    expect(await graph.claimRollback(serviceId)).not.toBeNull();
  });

  it('imports services in bulk, all or nothing', async () => {
    const base = { repo: 'acme/bulk', health_url: 'http://localhost/health' };
    const [a, b] = [`bulk-a-${suffix}`, `bulk-b-${suffix}`];
    const count = async () =>
      (await executeQuery('MATCH (s:Service) WHERE s.name IN $names RETURN count(s) AS n', { names: [a, b] })).records[0].get('n');
    try {
      await expect(graph.bulkCreateServices([
        { ...base, name: a }, { ...base, name: b, repo: { invalid: true } as any },
      ])).rejects.toThrow();
      expect(await count()).toBe(0);

      const list = [{ ...base, name: a, dependencies: [b, 'missing'] }, { ...base, name: b }];
      expect(await graph.bulkCreateServices(list)).toMatchObject({ created: 2, updated: 0, dependenciesLinked: 1, errors: [{ service: a }] });
      expect(await graph.bulkCreateServices(list)).toMatchObject({ created: 0, updated: 2, dependenciesLinked: 1 });
      const id = (await graph.getAllServices()).find((s) => s.name === a)!.id;
      expect(await graph.deleteService(id)).toBe(true);
      expect(await graph.deleteService(id)).toBe(false);
    } finally {
      await executeQuery('MATCH (s:Service) WHERE s.name IN $names DETACH DELETE s', { names: [a, b] });
    }
  });

  it('stores whole numbers as integers and returns them as plain numbers', async () => {
    const d = await deploy(1, 'success', { workflowRunId: 51623915672 });
    expect(d).toMatchObject({ workflowRunId: 51623915672, duration: 300 });
    await graph.createHealthCheck(serviceId, 'healthy', 200, 12.6, null);
    const { records } = await executeQuery(
      `MATCH (d:Deployment { id: $id })-[:HAS_HEALTH]->(h)
       RETURN toString(d.duration) AS duration, toString(h.statusCode) AS code, toString(h.responseTimeMs) AS ms`,
      { id: d.id }
    );
    expect(records[0].toObject()).toEqual({ duration: expect.stringMatching(/^\d+$/), code: '200', ms: '13' });
  });

  it('replaces dependencies, and follows them through other services and cycles', async () => {
    const far = (await graph.createService({
      name: `far-${suffix}`, repoUrl: 'acme/api', healthEndpoint: 'http://localhost/health',
    })).id;
    try {
      expect(await graph.setDependencies(far, [dependentId, far, 'unknown'])).toEqual([dependentId]);
      expect((await graph.getDependentServices(serviceId)).map((s) => s.id)).toEqual([far, dependentId]);
      expect(await graph.getDependencies()).toEqual(expect.arrayContaining([
        { serviceId: far, dependsOn: dependentId }, { serviceId: dependentId, dependsOn: serviceId },
      ]));

      await graph.setDependencies(serviceId, [far]); // now a cycle
      expect((await graph.getDependentServices(serviceId)).map((s) => s.id)).toEqual([far, dependentId]);

      expect(await graph.setDependencies(far, [])).toEqual([]);
      expect((await graph.getDependentServices(serviceId)).map((s) => s.id)).toEqual([dependentId]);
      expect(await graph.setDependencies('unknown', [])).toBeNull();
    } finally {
      await executeQuery('MATCH (s:Service { id: $far }) DETACH DELETE s', { far });
    }
  });

  it('lists the rollbacks of a service', async () => {
    const [good, bad] = [await deploy(1, 'success'), await deploy(2, 'failure')];
    await graph.createRollback({
      deploymentId: bad.id, targetDeploymentId: good.id, trigger: 'manual', strategy: 'rerun', status: 'failed',
    });
    expect(await graph.getRollbacks(serviceId)).toMatchObject([{ deploymentId: bad.id, targetDeploymentId: good.id, status: 'failed' }]);
    expect(await graph.getRollbacks(dependentId)).toEqual([]);
  });

  it('finds services that depend on this one', async () => {
    expect((await graph.getDependentServices(serviceId)).map((s) => s.id)).toEqual([dependentId]);
  });
});
