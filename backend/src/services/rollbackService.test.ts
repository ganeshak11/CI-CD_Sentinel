jest.mock('./graphService');
jest.mock('./notificationService');
jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));

import axios from 'axios';
import * as graphService from './graphService';
import * as notificationService from './notificationService';
import {
  AUTO_ROLLBACK_COOLDOWN_MS,
  getRollbackPreview,
  rollbackIfDegraded,
  rollbackOnCriticalErrors,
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
    graph.claimRollback.mockResolvedValue('claim-1');
    graph.releaseRollback.mockResolvedValue();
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
        reason: '3 consecutive health check failures',
      });
    });

    it("records and announces 'failed' when GitHub rejects the call", async () => {
      post.mockRejectedValue(new Error('403'));

      await expect(triggerAutoRollback('svc-1', AFTER_DEPLOY)).resolves.toBe(false);

      const failed = expect.objectContaining({ status: 'failed' });
      expect(graph.createRollback).toHaveBeenCalledWith(failed);
      expect(notify.sendRollbackAlert).toHaveBeenCalledWith(failed, expect.anything(), target, null);
      expect(notify.sendRollbackComment).toHaveBeenCalledWith(failed, expect.anything(), target, null);
      expect(notify.sendRollbackEmail).toHaveBeenCalledWith(failed, expect.anything(), target, 'alerts@example.com', null);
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

    it('asks for manual intervention only once when there is no target', async () => {
      graph.getRollbackTarget.mockResolvedValue(null);
      graph.setIntervention.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
      await triggerAutoRollback('svc-1', AFTER_DEPLOY);
      await triggerAutoRollback('svc-1', AFTER_DEPLOY);
      expect(graph.setIntervention).toHaveBeenCalledWith('svc-1', 'dep-bad');
      expect(notify.sendInterventionAlert).toHaveBeenCalledTimes(1);
    });

    it('leaves the decision to whoever claimed it first', async () => {
      graph.claimRollback.mockResolvedValue(null);
      await expect(triggerAutoRollback('svc-1', AFTER_DEPLOY)).resolves.toBe(false);
      expect(post).not.toHaveBeenCalled();
      expect(graph.releaseRollback).not.toHaveBeenCalled();
    });

    it('releases its claim even after an error', async () => {
      graph.getCurrentDeployment.mockRejectedValue(new Error('db down'));
      await triggerAutoRollback('svc-1', AFTER_DEPLOY);
      expect(graph.releaseRollback).toHaveBeenCalledWith('svc-1', 'claim-1');
    });

    it('never throws into the health worker', async () => {
      graph.getServiceById.mockRejectedValue(new Error('db down'));
      await expect(triggerAutoRollback('svc-1', AFTER_DEPLOY)).resolves.toBe(false);
    });
  });

  describe('rollbackIfDegraded', () => {
    const degraded = {
      total: 6, healthy: 0, statusBefore: 'healthy' as const,
      firstAt: '2026-01-02T00:01:00.000Z', lastAt: '2026-01-02T00:06:00.000Z',
    };

    it('rolls back after 5 degraded minutes since the deployment', async () => {
      graph.getHealthSince.mockResolvedValue(degraded);
      await expect(rollbackIfDegraded('svc-1')).resolves.toBe(true);
      expect(graph.createRollback).toHaveBeenCalledWith(
        expect.objectContaining({ reason: expect.stringContaining('Degraded') })
      );
    });

    it.each([
      ['too short', { lastAt: '2026-01-02T00:05:59.000Z' }],
      ['healthy at some point since', { healthy: 1 }],
      ['already slow before the deployment', { statusBefore: 'degraded' as const }],
      ['no earlier health data', { statusBefore: null }],
    ])('does nothing when %s', async (_name, over) => {
      graph.getHealthSince.mockResolvedValue({ ...degraded, ...over });
      await expect(rollbackIfDegraded('svc-1')).resolves.toBe(false);
      expect(post).not.toHaveBeenCalled();
    });
  });

  describe('rollbackOnCriticalErrors', () => {
    const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
    const failed = { ...failing, conclusion: 'failure' as const, completedAt: minutesAgo(2) };
    const errors = [{ severity: 'critical' as const, count: 11 }];
    const health = (status: 'healthy' | 'unhealthy', checkedAt: string) =>
      graph.getServiceById.mockResolvedValue({
        ...service, latestDeployment: null,
        latestHealth: { id: 'h', serviceId: 'svc-1', status, statusCode: 500, responseTimeMs: 1, error: null, checkedAt },
      });
    beforeEach(() => {
      graph.getCurrentDeployment.mockResolvedValue(failed);
      health('unhealthy', minutesAgo(1));
    });

    it('rolls back when the service is also unhealthy', async () => {
      await expect(rollbackOnCriticalErrors(failed, errors)).resolves.toBe(true);
    });

    it('needs more than 10 critical errors', async () => {
      const few = [{ severity: 'critical' as const, count: 10 }, { severity: 'warning' as const, count: 50 }];
      await expect(rollbackOnCriticalErrors(failed, few)).resolves.toBe(false);
    });

    it('leaves a healthy service alone, and ignores checks from before the deployment', async () => {
      health('healthy', minutesAgo(1));
      await expect(rollbackOnCriticalErrors(failed, errors)).resolves.toBe(false);
      health('unhealthy', minutesAgo(3));
      await expect(rollbackOnCriticalErrors(failed, errors)).resolves.toBe(false);
      expect(post).not.toHaveBeenCalled();
    });

    it('ignores a deployment that finished more than 5 minutes ago', async () => {
      await expect(rollbackOnCriticalErrors({ ...failed, completedAt: minutesAgo(6) }, errors)).resolves.toBe(false);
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
