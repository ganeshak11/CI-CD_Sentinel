import * as graphService from './graphService';
import { getChangedFiles } from './github.service';
import * as notificationService from './notificationService';
import { fetchLogs } from './logFetchJob';
import { analyzeLog } from './rcaService';
import { assessDeployment } from './riskService';
import { rollbackOnCriticalErrors } from './rollbackService';
import {
  CreateDeploymentInput,
  CreateCommitInput,
  Deployment,
  DeploymentConclusion,
  RcaStatus,
  Service,
} from '../types/deployment.types';

/**
 * Simple glob matcher to match file path against glob pattern.
 * Supports * (single level match) and ** (multi-level match).
 */
export function matchGlob(filePath: string, pattern: string): boolean {
  if (!pattern || pattern.trim() === '') {
    return true; // Empty path filter matches everything
  }

  // Standardize paths to use forward slashes
  const cleanPath = filePath.replace(/\\/g, '/');
  let cleanPattern = pattern.replace(/\\/g, '/');

  // Strip leading "./" if present
  if (cleanPattern.startsWith('./')) {
    cleanPattern = cleanPattern.substring(2);
  }

  // Convert glob to regex
  const escapedPattern = cleanPattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&') // escape regex characters except *, ?
    .replace(/\*\*/g, '@@')               // temporarily replace **
    .replace(/\*/g, '[^/]*')              // replace * with match within folder
    .replace(/@@/g, '.*');                // replace ** with match across folders

  const regex = new RegExp(`^${escapedPattern}$`);
  return regex.test(cleanPath);
}

/**
 * Handle incoming workflow_run webhook payload.
 * Evaluates repository services and handles microservice or monorepo path routing.
 */
export async function handleWorkflowRun(payload: any): Promise<{ message: string }> {
  if (!payload || !payload.workflow_run || !payload.repository) {
    throw new Error('Invalid webhook payload: missing workflow_run or repository');
  }

  const { workflow_run: workflowRun, repository } = payload;
  const repoFullName = repository.full_name;
  const repoUrl = repository.html_url;

  const workflowRunId = workflowRun.id;
  const workflowName = workflowRun.name || 'CI/CD Pipeline';
  const branch = workflowRun.head_branch;
  const commitSha = workflowRun.head_sha;
  const statusRaw = workflowRun.status;
  const conclusionRaw = workflowRun.conclusion;
  const triggeredBy = workflowRun.actor?.login || 'unknown';
  const startedAt = workflowRun.created_at || new Date().toISOString();
  
  // Set completedAt only if the run status is completed
  const completedAt = statusRaw === 'completed' 
    ? (workflowRun.updated_at || new Date().toISOString()) 
    : null;

  console.log(`[webhookService] Processing workflow_run ${workflowRunId} (${statusRaw}) for repository ${repoFullName}`);

  // Find all services registered to this repository URL
  const services = await graphService.findServicesByRepo(repoFullName);

  if (services.length === 0) {
    console.log(`[webhookService] Repo ${repoFullName} is not registered. Skipping.`);
    return { message: 'Repository not registered in Service Registry. Skipped.' };
  }

  let matchedServices: Service[] = [];

  if (services.length === 1) {
    // Microservice path: 1 service registered
    matchedServices = services;
    console.log(`[webhookService] Microservice path matched for service: ${services[0].name}`);
  } else {
    // Monorepo path: N services registered
    console.log(`[webhookService] Monorepo path matched. Evaluating ${services.length} services...`);
    try {
      const changedFiles = await getChangedFiles(repoFullName, commitSha);
      console.log(`[webhookService] Commit ${commitSha} changed files:`, changedFiles.map((file) => file.path));

      matchedServices = services.filter((service) => {
        if (!service.pathFilter || service.pathFilter.trim() === '') {
          console.log(`[webhookService] Service ${service.name} has no pathFilter. Matching by default.`);
          return true;
        }

        const isMatch = changedFiles.some((file) => matchGlob(file.path, service.pathFilter!));
        console.log(`[webhookService] Service ${service.name} pathFilter "${service.pathFilter}" matched: ${isMatch}`);
        return isMatch;
      });
    } catch (err: any) {
      console.error(`[webhookService] Failed to fetch changed files for monorepo routing: ${err.message}`);
      // Fallback: match services with empty pathFilters since we can't confirm file changes
      matchedServices = services.filter((service) => !service.pathFilter || service.pathFilter.trim() === '');
      console.log(`[webhookService] Fallback: matched ${matchedServices.length} service(s) with empty path filters.`);
    }
  }

  if (matchedServices.length === 0) {
    console.log(`[webhookService] No services matched the changed paths in monorepo. Skipping deployment creation.`);
    return { message: 'No service paths were matched. Skipped.' };
  }

  // Create/Merge deployment nodes for all matched services
  const deployments: Deployment[] = [];
  for (const service of matchedServices) {
    const deploymentInput: CreateDeploymentInput = {
      workflowRunId,
      workflowName,
      branch,
      status: statusRaw === 'completed' ? 'completed' : 'in_progress',
      conclusion: (conclusionRaw as DeploymentConclusion) ?? null,
      triggeredBy,
      startedAt,
      attemptStartedAt: workflowRun.run_started_at,
      completedAt,
      serviceId: service.id,
      commitSha,
    };

    console.log(`[webhookService] Merging deployment for service ${service.name}...`);
    const deployment = await graphService.createDeployment(deploymentInput);
    deployments.push(deployment);

    // Send failure notifications asynchronously (non-blocking)
    if (deployment.conclusion === 'failure') {
      console.log(`[webhookService] Deployment failed for ${service.name}. Sending notifications...`);
      
      // Send Slack alert (fire and forget)
      notificationService.sendDeploymentAlert(deployment, service).catch((err) => {
        console.error(`[webhookService] Failed to send Slack alert for deployment ${deployment.id}:`, err);
      });

      // Send email alert if ALERT_EMAIL is configured (fire and forget)
      const alertEmail = process.env.ALERT_EMAIL;
      if (alertEmail) {
        notificationService.sendDeploymentFailureEmail(deployment, service, alertEmail).catch((err) => {
          console.error(`[webhookService] Failed to send email alert for deployment ${deployment.id}:`, err);
        });
      }
    }
  }

  // Create commit node and link it to all created deployments (linked via workflowRunId)
  const commitInput: CreateCommitInput = {
    sha: commitSha,
    message: workflowRun.head_commit?.message || `Commit ${commitSha}`,
    author: workflowRun.head_commit?.author?.name || triggeredBy,
    authorEmail: workflowRun.head_commit?.author?.email || 'unknown@noreply.github.com',
    timestamp: workflowRun.head_commit?.timestamp || startedAt,
    repoUrl,
  };

  console.log(`[webhookService] Linking commit ${commitSha} to deployment(s) for run ${workflowRunId}...`);
  await graphService.createCommit(commitInput, workflowRunId);

  // ─── V2: analysis (never delays or fails the webhook response) ──────────────
  if (conclusionRaw === 'failure') {
    await setRcaStatus(deployments, 'pending');
  } else if (conclusionRaw === 'success') {
    // A re-run that passes makes the errors of its failed attempt obsolete
    await setRcaStatus(deployments, null);
    for (const deployment of deployments) {
      graphService.replaceErrorPatterns(deployment.id, []).catch((err) => {
        console.error(`[webhookService] Failed to clear error patterns: ${err.message}`);
      });
    }
  }
  analyzeRun(repoFullName, commitSha, deployments, conclusionRaw === 'failure').catch((err) => {
    console.error(`[webhookService] Analysis error (non-fatal): ${err.message}`);
  });

  const matchedNames = matchedServices.map((s) => s.name).join(', ');
  return { message: `Successfully registered deployment for services: [${matchedNames}]` };
}

async function setRcaStatus(deployments: Deployment[], rcaStatus: RcaStatus | null) {
  for (const { id } of deployments) {
    try {
      await graphService.updateDeployment(id, { rcaStatus });
    } catch (err: any) {
      console.error(`[webhookService] Failed to set RCA status: ${err.message}`);
    }
  }
}

/** Record the changed files, score the risk and, for a failed run, find the cause. */
async function analyzeRun(
  repoFullName: string,
  commitSha: string,
  deployments: Deployment[],
  failed: boolean
): Promise<void> {
  const [files, logText] = await Promise.all([
    getChangedFiles(repoFullName, commitSha).catch(() => null), // already logged
    failed
      ? fetchLogs(repoFullName, deployments[0].workflowRunId).catch((err) => {
          console.error(`[webhookService] Log fetch failed (non-fatal): ${err.message}`);
          return null;
        })
      : null,
  ]);

  for (const file of files ?? []) {
    try {
      await graphService.createFileChange(commitSha, file.path, file.changeType, {
        additions: file.additions,
        deletions: file.deletions,
      });
    } catch (err: any) {
      console.error(`[webhookService] Failed to create file change node: ${err.message}`);
    }
  }

  const patterns = logText ? analyzeLog(logText, (files ?? []).map((file) => file.path)) : [];
  if (failed) {
    console.log(`[webhookService] RCA found ${patterns.length} error pattern(s) for commit ${commitSha}`);
  }

  // Deployments of THIS run; a newer one may exist by now
  for (const deployment of deployments) {
    if (failed) {
      try {
        if (logText) await graphService.replaceErrorPatterns(deployment.id, patterns);
        await setRcaStatus([deployment], logText ? 'complete' : 'unavailable');
      } catch (err: any) {
        console.error(`[webhookService] Failed to store error patterns: ${err.message}`);
        await setRcaStatus([deployment], 'unavailable');
      }
    }
    // Without the file list a score would look low for the wrong reason
    if (files) {
      try {
        await assessDeployment(deployment, files);
      } catch (err: any) {
        console.error(`[webhookService] Failed to score risk: ${err.message}`);
      }
    }
    if (failed) await rollbackOnCriticalErrors(deployment, patterns);
  }
}
