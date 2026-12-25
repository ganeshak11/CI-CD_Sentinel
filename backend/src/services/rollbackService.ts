/**
 * rollbackService.ts
 *
 * Automatic rollbacks go through triggerAutoRollback(), when:
 *  - 3 consecutive health checks fail (healthWorker), or
 *  - the service has been degraded for 5 minutes since the deployment, or
 *  - the deployment logged more than 10 critical errors and the service is not
 *    healthy, which saves waiting for the 3 checks.
 * Manual ones go through triggerManualRollback(), via the API.
 *
 * All restore the last successful deployment that came before the failing one
 * using the service's rollback strategy:
 *  - rerun (default): re-run that deployment's workflow run.
 *  - workflow_dispatch: start its workflow with the commit to deploy as the
 *    `rollback_sha` input. The workflow must declare that input.
 */

import axios from 'axios';
import * as graphService from './graphService';
import * as notificationService from './notificationService';
import { withRetry } from '../utils/retry';
import { Deployment, DeploymentWithRCA, ErrorPattern, Rollback, RollbackStrategy, Service } from '../types/deployment.types';

/** Minimum gap between automatic rollback attempts for one service. */
export const AUTO_ROLLBACK_COOLDOWN_MS = 15 * 60 * 1000;

/** How long a service may stay degraded after a deployment. */
export const DEGRADED_LIMIT_MS = 5 * 60 * 1000;

/** Critical errors count only this soon after the deployment finished. */
const CRITICAL_ERROR_WINDOW_MS = 5 * 60 * 1000;
const CRITICAL_ERROR_LIMIT = 10;

/** An expected failure, carrying the HTTP status the API should answer with. */
export class RollbackError extends Error {
  constructor(public readonly statusCode: number, message: string) {
    super(message);
    this.name = 'RollbackError';
  }
}

export interface RollbackPreview {
  targetDeployment: Deployment;
  dependentServices: Service[];
  riskLevel: 'low' | 'medium' | 'high';
  reason: string;
}

export interface RedeployResult {
  deploymentId: string;
  triggeredAt: string;
  status: 'triggered';
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

// ─── Automatic Rollback (Tier 1) ──────────────────────────────────────────────

/**
 * Roll a service back after repeated failed health checks. Never throws.
 *
 * @param serviceId The unhealthy service
 * @param unhealthySince Time of the oldest check in the unhealthy streak
 * @param reason Why, for the record and the alerts
 * @returns true only if GitHub accepted the rollback
 */
export async function triggerAutoRollback(
  serviceId: string,
  unhealthySince: string,
  reason = '3 consecutive health check failures'
): Promise<boolean> {
  let claim: string | null = null;
  try {
    claim = await graphService.claimRollback(serviceId);
    if (!claim) {
      console.log(`[rollbackService] Another check is already deciding on a rollback of ${serviceId}. Skipping.`);
      return false;
    }

    const service = await graphService.getServiceById(serviceId);
    if (!service) {
      console.warn(`[rollbackService] Service ${serviceId} not found. Skipping auto-rollback.`);
      return false;
    }

    const failing = await graphService.getCurrentDeployment(serviceId);
    if (!failing) {
      console.warn(`[rollbackService] ${service.name} has no finished deployment. Skipping auto-rollback.`);
      return false;
    }

    // Checks from before this deployment finished say nothing about it.
    // Without this, a fresh fix would be rolled back for its predecessor's failures.
    if (
      failing.completedAt &&
      new Date(failing.completedAt).getTime() > new Date(unhealthySince).getTime()
    ) {
      console.log(`[rollbackService] ${service.name} was deployed during the unhealthy streak. Waiting for more checks.`);
      return false;
    }

    const since = new Date(Date.now() - AUTO_ROLLBACK_COOLDOWN_MS).toISOString();
    const blocking = await graphService.getBlockingRollback(serviceId, failing.id, since);
    if (blocking) {
      console.log(`[rollbackService] ${service.name} already has rollback ${blocking.id} (${blocking.status}). Skipping auto-rollback.`);
      return false;
    }

    const target = await graphService.getRollbackTarget(failing.id);
    if (!target) {
      console.warn(`[rollbackService] No healthy deployment found for service ${service.name}. Skipping auto-rollback.`);
      // Only the first time, or every failed check would send another alert
      if (await graphService.setIntervention(serviceId, failing.id)) {
        await notificationService.sendInterventionAlert(service, failing, reason, await loadRCA(failing.id));
      }
      return false;
    }

    const rollback = await performRollback(service, failing, target, 'automatic', reason);
    return rollback.status === 'triggered';
  } catch (err) {
    console.error('[rollbackService] Unexpected error in triggerAutoRollback:', errorMessage(err));
    return false;
  } finally {
    if (claim) {
      await graphService.releaseRollback(serviceId, claim).catch((err) => {
        console.error('[rollbackService] Failed to release the rollback claim:', errorMessage(err));
      });
    }
  }
}

/**
 * Roll back if the service was healthy before its current deployment and has
 * been degraded or worse ever since, for at least 5 minutes. A service that was
 * always slow is left alone. Never throws.
 */
export async function rollbackIfDegraded(serviceId: string): Promise<boolean> {
  try {
    const current = await graphService.getCurrentDeployment(serviceId);
    if (!current?.completedAt) return false;

    // Stored check times have milliseconds; GitHub's do not
    const completedAt = new Date(current.completedAt).toISOString();
    const health = await graphService.getHealthSince(serviceId, completedAt);
    if (health.statusBefore !== 'healthy' || health.healthy > 0 || !health.firstAt || !health.lastAt) {
      return false;
    }
    const duration = new Date(health.lastAt).getTime() - new Date(health.firstAt).getTime();
    if (duration < DEGRADED_LIMIT_MS) return false;

    return await triggerAutoRollback(serviceId, health.firstAt, 'Degraded for over 5 minutes since the deployment');
  } catch (err) {
    console.error('[rollbackService] Unexpected error in rollbackIfDegraded:', errorMessage(err));
    return false;
  }
}

/**
 * Roll back right after a failed deployment that logged many critical errors,
 * if the service is also not healthy. A failed build alone usually means that
 * nothing was deployed, so there would be nothing to undo. Never throws.
 */
export async function rollbackOnCriticalErrors(
  deployment: Deployment,
  patterns: Pick<ErrorPattern, 'severity' | 'count'>[]
): Promise<boolean> {
  try {
    const critical = patterns
      .filter((p) => p.severity === 'critical')
      .reduce((sum, p) => sum + (p.count ?? 1), 0);
    const age = Date.now() - new Date(deployment.completedAt ?? 0).getTime();
    if (critical <= CRITICAL_ERROR_LIMIT || age > CRITICAL_ERROR_WINDOW_MS) return false;

    const [service, current] = await Promise.all([
      graphService.getServiceById(deployment.serviceId),
      graphService.getCurrentDeployment(deployment.serviceId),
    ]);
    const health = service?.latestHealth;
    if (current?.id !== deployment.id || !health || health.status === 'healthy') return false;
    // A check from before the deployment finished says nothing about it
    if (new Date(health.checkedAt).getTime() < new Date(deployment.completedAt!).getTime()) return false;

    return await triggerAutoRollback(
      deployment.serviceId, health.checkedAt, `${critical} critical errors, and the service is ${health.status}`
    );
  } catch (err) {
    console.error('[rollbackService] Unexpected error in rollbackOnCriticalErrors:', errorMessage(err));
    return false;
  }
}

// ─── Manual Rollback (Tier 2) ─────────────────────────────────────────────────

/**
 * Roll back the given deployment. An explicit request ignores the cooldown.
 *
 * @returns The recorded attempt; check `status`, it is 'failed' if GitHub refused
 * @throws RollbackError if there is nothing to roll back, or to roll back to
 */
export async function triggerManualRollback(
  deploymentId: string,
  reason = 'Requested from the API'
): Promise<Rollback> {
  const { deployment, service } = await loadDeployment(deploymentId);
  const target = await requireRollbackTarget(deploymentId);
  return performRollback(service, deployment, target, 'manual', reason);
}

/**
 * Describe what a rollback of the given deployment would do.
 */
export async function getRollbackPreview(deploymentId: string): Promise<RollbackPreview> {
  const { deployment } = await loadDeployment(deploymentId);
  const targetDeployment = await requireRollbackTarget(deploymentId);
  const dependentServices = await graphService.getDependentServices(deployment.serviceId);

  // Risk estimate: how often this service's recent deployments failed
  const recent = await graphService.getDeployments(deployment.serviceId, 10, 0);
  const failureRate = recent.length
    ? recent.filter((d) => d.conclusion === 'failure').length / recent.length
    : 0;
  const riskLevel = failureRate > 0.5 ? 'high' : failureRate > 0.2 ? 'medium' : 'low';

  return {
    targetDeployment,
    dependentServices,
    riskLevel,
    reason: `${recent.length} recent deployments, ${(failureRate * 100).toFixed(1)}% failure rate`,
  };
}

/**
 * Re-run the exact workflow run of a deployment. This is not a rollback, so no
 * Rollback node is recorded (it would block automatic rollbacks).
 */
export async function triggerRedeploy(deploymentId: string): Promise<RedeployResult> {
  const { deployment, service } = await loadDeployment(deploymentId);

  try {
    await withRetry(() => rerunWorkflow(service.repoUrl, deployment));
  } catch (err) {
    throw new RollbackError(502, `GitHub did not accept the redeploy: ${errorMessage(err)}`);
  }

  return { deploymentId, triggeredAt: new Date().toISOString(), status: 'triggered' };
}

// ─── Shared logic ─────────────────────────────────────────────────────────────

async function loadDeployment(deploymentId: string) {
  const deployment = await graphService.getDeploymentById(deploymentId);
  if (!deployment) throw new RollbackError(404, 'Deployment not found');

  const service = await graphService.getServiceById(deployment.serviceId);
  if (!service) throw new RollbackError(404, 'Service not found');

  return { deployment, service };
}

async function requireRollbackTarget(deploymentId: string): Promise<Deployment> {
  const target = await graphService.getRollbackTarget(deploymentId);
  if (!target) throw new RollbackError(409, 'No earlier healthy deployment to roll back to');
  return target;
}

/**
 * Call GitHub, record the attempt with its real outcome, and notify the team.
 */
async function performRollback(
  service: Service,
  failing: Deployment,
  target: Deployment,
  trigger: Rollback['trigger'],
  reason: string
): Promise<Rollback> {
  const strategy: RollbackStrategy = service.rollbackStrategy || 'rerun';
  let status: Rollback['status'] = 'triggered';

  try {
    if (strategy === 'workflow_dispatch') {
      await withRetry(() => dispatchWorkflow(service.repoUrl, target));
    } else {
      await withRetry(() => rerunWorkflow(service.repoUrl, target));
    }
  } catch (err) {
    status = 'failed';
    console.error(`[rollbackService] Failed to call GitHub API for rollback: ${errorMessage(err)}`);
  }

  const rollback = await graphService.createRollback({
    deploymentId: failing.id,
    targetDeploymentId: target.id,
    trigger,
    strategy,
    status,
    reason,
  });
  console.log(`[rollbackService] Recorded ${trigger} rollback ${rollback.id} of ${service.name}: ${status}`);

  if (status === 'triggered' && service.interventionDeploymentId) {
    await graphService.setIntervention(service.id, null).catch((err) => {
      console.error(`[rollbackService] Failed to clear the intervention flag: ${errorMessage(err)}`);
    });
  }

  // The senders catch and log their own errors
  const rca = await loadRCA(failing.id);
  await Promise.all([
    notificationService.sendRollbackAlert(rollback, service, target, rca),
    process.env.ALERT_EMAIL
      ? notificationService.sendRollbackEmail(rollback, service, target, process.env.ALERT_EMAIL, rca)
      : undefined,
    notificationService.sendRollbackComment(rollback, service, target, rca),
  ]);

  return rollback;
}

/** RCA data only enriches the alerts, so failing to load it must not stop them. */
async function loadRCA(deploymentId: string): Promise<DeploymentWithRCA | null> {
  try {
    return (await graphService.getDeploymentWithRCA(deploymentId)) ?? null;
  } catch (err) {
    console.error(`[rollbackService] Failed to load the RCA for the alerts: ${errorMessage(err)}`);
    return null;
  }
}

/** axios config for GitHub calls. axios rejects on any non-2xx response. */
function githubRequest() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN not configured');

  return {
    headers: {
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      Accept: 'application/vnd.github+json',
    },
    timeout: 10000,
  };
}

/** POST /repos/{owner}/{repo}/actions/runs/{run_id}/rerun */
async function rerunWorkflow(repoFullName: string, deployment: Deployment): Promise<void> {
  await axios.post(
    `https://api.github.com/repos/${repoFullName}/actions/runs/${deployment.workflowRunId}/rerun`,
    {},
    githubRequest()
  );
}

/**
 * POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches
 *
 * `ref` can only be a branch or tag, so the commit to restore is passed as the
 * `rollback_sha` input. GitHub rejects inputs a workflow does not declare, so a
 * workflow that is not set up for this fails instead of deploying the branch head.
 */
async function dispatchWorkflow(repoFullName: string, deployment: Deployment): Promise<void> {
  const actionsUrl = `https://api.github.com/repos/${repoFullName}/actions`;
  const { data: run } = await axios.get(
    `${actionsUrl}/runs/${deployment.workflowRunId}`,
    githubRequest()
  );

  await axios.post(
    `${actionsUrl}/workflows/${run.workflow_id}/dispatches`,
    { ref: run.head_branch, inputs: { rollback_sha: run.head_sha } },
    githubRequest()
  );
}
