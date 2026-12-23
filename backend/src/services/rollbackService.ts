/**
 * rollbackService.ts
 *
 * Tier 1 — Automatic: healthWorker calls triggerAutoRollback() after 3
 * consecutive unhealthy checks.
 * Tier 2 — Manual: triggerManualRollback() via the API.
 *
 * Both restore the last successful deployment that came before the failing one
 * using the service's rollback strategy:
 *  - rerun (default): re-run that deployment's workflow run.
 *  - workflow_dispatch: start its workflow with the commit to deploy as the
 *    `rollback_sha` input. The workflow must declare that input.
 */

import axios from 'axios';
import * as graphService from './graphService';
import * as notificationService from './notificationService';
import { Deployment, Rollback, RollbackStrategy, Service } from '../types/deployment.types';

/** Minimum gap between automatic rollback attempts for one service. */
export const AUTO_ROLLBACK_COOLDOWN_MS = 15 * 60 * 1000;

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
 * @returns true only if GitHub accepted the rollback
 */
export async function triggerAutoRollback(
  serviceId: string,
  unhealthySince: string
): Promise<boolean> {
  try {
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
      return false;
    }

    const rollback = await performRollback(service, failing, target, 'automatic');
    return rollback.status === 'triggered';
  } catch (err) {
    console.error('[rollbackService] Unexpected error in triggerAutoRollback:', errorMessage(err));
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
export async function triggerManualRollback(deploymentId: string): Promise<Rollback> {
  const { deployment, service } = await loadDeployment(deploymentId);
  const target = await requireRollbackTarget(deploymentId);
  return performRollback(service, deployment, target, 'manual');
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
    await rerunWorkflow(service.repoUrl, deployment);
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
  trigger: Rollback['trigger']
): Promise<Rollback> {
  const strategy: RollbackStrategy = service.rollbackStrategy || 'rerun';
  let status: Rollback['status'] = 'triggered';

  try {
    if (strategy === 'workflow_dispatch') {
      await dispatchWorkflow(service.repoUrl, target);
    } else {
      await rerunWorkflow(service.repoUrl, target);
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
  });
  console.log(`[rollbackService] Recorded ${trigger} rollback ${rollback.id} of ${service.name}: ${status}`);

  // Both senders catch and log their own errors
  await notificationService.sendRollbackAlert(rollback, service, target);
  if (process.env.ALERT_EMAIL) {
    await notificationService.sendRollbackEmail(rollback, service, target, process.env.ALERT_EMAIL);
  }

  return rollback;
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
