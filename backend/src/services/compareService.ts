/**
 * compareService.ts — Side-by-side comparison of two deployments of a service.
 */

import * as graphService from './graphService';
import { DeploymentHealth } from './graphService';
import { compareCommits, FileDiff } from './github.service';
import { RollbackError } from './rollbackService';
import { DeploymentWithRCA, ErrorPattern } from '../types/deployment.types';

export interface DeploymentComparison {
  current: DeploymentWithRCA & { health: DeploymentHealth };
  previous: DeploymentWithRCA & { health: DeploymentHealth };
  /** null if GitHub could not provide the diff */
  diff: FileDiff[] | null;
  newErrorPatterns: ErrorPattern[];
  /** Files that are both in the diff and mentioned next to an error */
  suspectFiles: string[];
}

/**
 * @param previousId A deployment id, or 'last-working' for the last healthy one before `id`
 */
export async function compareDeployments(id: string, previousId: string): Promise<DeploymentComparison> {
  if (previousId === 'last-working') {
    const target = await graphService.getRollbackTarget(id);
    if (!target) throw new RollbackError(404, 'No earlier healthy deployment to compare with');
    previousId = target.id;
  }

  const [current, previous] = await Promise.all([load(id), load(previousId)]);
  if (current.deployment.serviceId !== previous.deployment.serviceId) {
    throw new RollbackError(400, 'The deployments belong to different services');
  }

  const diff = await loadDiff(current, previous);
  const knownTypes = new Set(previous.errorPatterns.map((e) => e.type));
  const related = new Set(current.errorPatterns.flatMap((e) => e.relatedFiles ?? []));

  return {
    current,
    previous,
    diff,
    newErrorPatterns: current.errorPatterns.filter((e) => !knownTypes.has(e.type)),
    suspectFiles: (diff ?? current.changedFiles).map((f) => f.path).filter((path) => related.has(path)),
  };
}

async function load(id: string) {
  const [rca, health] = await Promise.all([
    graphService.getDeploymentWithRCA(id),
    graphService.getDeploymentHealth(id).catch(() => null),
  ]);
  if (!rca) throw new RollbackError(404, 'Deployment not found');
  return { ...rca, health: health ?? { checks: 0, healthyRate: null, avgResponseMs: null } };
}

async function loadDiff(current: DeploymentWithRCA, previous: DeploymentWithRCA) {
  if (!current.commit || !previous.commit) return null;
  const service = await graphService.getServiceById(current.deployment.serviceId);
  if (!service) return null;
  try {
    return await compareCommits(service.repoUrl, previous.commit.sha, current.commit.sha);
  } catch (err) {
    console.error('[compareService] Failed to fetch the diff:', err instanceof Error ? err.message : err);
    return null;
  }
}
