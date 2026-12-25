/**
 * graphService.ts — Neo4j Graph Query Layer
 *
 * This is the SINGLE source of truth for all Neo4j reads and writes.
 * Every other service (webhook, health, deployment) goes through here.
 *
 * Key rules enforced here:
 *  - MERGE is always used instead of CREATE to guarantee idempotency.
 *  - All node IDs use uuid v4 (except Commit which uses SHA as the natural key).
 *  - Relationships are always created with MERGE to avoid duplicates.
 *  - Repo identifiers use org/repo format (GitHub's repository.full_name).
 */

import neo4j from 'neo4j-driver';
import { v4 as uuidv4 } from 'uuid';
import { driver, executeQuery } from '../db/index';
import {
  Service,
  CreateServiceInput,
  Deployment,
  CreateDeploymentInput,
  Commit,
  CreateCommitInput,
  HealthCheck,
  HealthStatus,
  ServiceWithHealth,
  DeploymentWithCommit,
  BulkServiceConfig,
  BulkImportResult,
  ErrorPattern,
  File,
  Rollback,
  DeploymentWithRCA
} from '../types/deployment.types';

/** The driver stores plain numbers as floats, so whole numbers need this. */
const toInt = (value: number | null | undefined) =>
  value == null ? null : neo4j.int(Math.round(value));

// ─── Service Queries ──────────────────────────────────────────────────────────

/**
 * Adds `latestDeployment` and `latestHealth` to a matched service `s`.
 * Health is read from the service itself, not through its deployments: checks
 * start as soon as a service is registered, before it is ever deployed.
 */
const LATEST_DEPLOYMENT_AND_HEALTH = `
    CALL {
      WITH s
      OPTIONAL MATCH (d:Deployment)-[:DEPLOYED_TO]->(s)
      RETURN d AS latestDeployment ORDER BY d.startedAt DESC LIMIT 1
    }
    CALL {
      WITH s
      OPTIONAL MATCH (s)-[:HAS_HEALTH]->(h:HealthCheck)
      RETURN h AS latestHealth ORDER BY h.checkedAt DESC LIMIT 1
    }`;

/**
 * Create or retrieve a :Service node.
 * Uses MERGE on `name` to prevent duplicate registrations.
 *
 * After the node is created/updated, DEPENDS_ON relationships are
 * established for each dependency name (if any).
 *
 * @param input.repoUrl — must be in org/repo format (e.g. "ganeshak11/CI-CD_Sentinel")
 * @param input.pathFilter — optional glob for monorepo scoping (e.g. "services/payment/**")
 * @param input.dependencies — optional list of other service names this depends on
 * @param input.rollbackStrategy — "rerun" (default) or "workflow_dispatch"
 */
export async function createService(input: CreateServiceInput): Promise<Service> {
  const id = uuidv4();
  const now = new Date().toISOString();
  const environment = input.environment ?? 'production';
  const pathFilter = input.pathFilter ?? '';
  const rollbackStrategy = input.rollbackStrategy ?? 'rerun';

  const query = `
    MERGE (s:Service { name: $name })
    ON CREATE SET
      s.id               = $id,
      s.repoUrl          = $repoUrl,
      s.healthEndpoint   = $healthEndpoint,
      s.environment      = $environment,
      s.pathFilter       = $pathFilter,
      s.rollbackStrategy = $rollbackStrategy,
      s.createdAt        = $createdAt
    ON MATCH SET
      s.repoUrl          = $repoUrl,
      s.healthEndpoint   = $healthEndpoint,
      s.environment      = $environment,
      s.pathFilter       = $pathFilter,
      s.rollbackStrategy = $rollbackStrategy
    RETURN s
  `;

  const result = await executeQuery(query, {
    id,
    name: input.name,
    repoUrl: input.repoUrl,
    healthEndpoint: input.healthEndpoint,
    environment,
    pathFilter,
    rollbackStrategy,
    createdAt: now,
  });

  const service = result.records[0].get('s').properties as Service;

  // Create DEPENDS_ON relationships if dependencies are specified
  if (input.dependencies && input.dependencies.length > 0) {
    for (const depName of input.dependencies) {
      await executeQuery(
        `
        MATCH (s:Service { name: $name })
        MATCH (dep:Service { name: $depName })
        MERGE (s)-[:DEPENDS_ON]->(dep)
        `,
        { name: input.name, depName }
      );
    }
  }

  return service;
}

/**
 * Find all :Service nodes registered to a given repo.
 *
 * This is the primary lookup used by the webhook processor:
 * - Returns an array (may be 1 for microservice repos, N for monorepos)
 * - Returns empty array if the repo is not tracked (webhook is silently skipped)
 *
 * @param repoFullName — GitHub repository.full_name (org/repo format, e.g. "ganeshak11/CI-CD_Sentinel")
 */
export async function findServicesByRepo(repoFullName: string): Promise<Service[]> {
  const query = `
    MATCH (s:Service { repoUrl: $repoFullName })
    RETURN s
    ORDER BY s.name ASC
  `;

  const result = await executeQuery(query, { repoFullName });
  return result.records.map((row) => row.get('s').properties as Service);
}

/**
 * Fetch a single :Service by its internal id, including the latest deployment.
 */
export async function getServiceById(id: string): Promise<ServiceWithHealth | null> {
  const query = `
    MATCH (s:Service { id: $id })
    ${LATEST_DEPLOYMENT_AND_HEALTH}
    RETURN s, latestDeployment, latestHealth
  `;

  const result = await executeQuery(query, { id });
  if (result.records.length === 0) return null;

  const row = result.records[0];
  return {
    ...(row.get('s').properties as Service),
    latestDeployment: row.get('latestDeployment')?.properties ?? null,
    latestHealth: row.get('latestHealth')?.properties ?? null,
  };
}

/**
 * Fetch all :Service nodes with their latest deployment and health check.
 * Used by the health worker and the dashboard overview page.
 */
export async function getAllServices(): Promise<ServiceWithHealth[]> {
  const query = `
    MATCH (s:Service)
    ${LATEST_DEPLOYMENT_AND_HEALTH}
    RETURN s, latestDeployment, latestHealth
    ORDER BY s.name ASC
  `;

  const result = await executeQuery(query, {});
  return result.records.map((row) => ({
    ...(row.get('s').properties as Service),
    latestDeployment: row.get('latestDeployment')?.properties ?? null,
    latestHealth: row.get('latestHealth')?.properties ?? null,
  }));
}

/**
 * Bulk-create services from a parsed YAML config, in one transaction: either
 * all of them are saved or, if the database reports an error, none.
 *
 * A dependency on a service that does not exist is listed in `errors`; it does
 * not stop the import.
 *
 * @param services — parsed array from sentinel-services.yml
 */
export async function bulkCreateServices(
  services: BulkServiceConfig[]
): Promise<BulkImportResult> {
  const now = new Date().toISOString();
  const rows = services.map((svc) => ({
    id: uuidv4(),
    name: svc.name,
    props: {
      repoUrl: svc.repo,
      healthEndpoint: svc.health_url,
      environment: svc.environment ?? 'production',
      pathFilter: svc.path_filter ?? '',
      rollbackStrategy: svc.rollback_strategy ?? 'rerun',
    },
  }));
  const links = services.flatMap((svc) =>
    (svc.dependencies ?? []).map((dependency) => ({ name: svc.name, dependency }))
  );

  const session = driver.session();
  try {
    // Runs again by itself after a short database failure
    return await session.executeWrite(async (tx) => {
      const saved = await tx.run(
        `
        UNWIND $rows AS row
        MERGE (s:Service { name: row.name })
        ON CREATE SET s.id = row.id, s.createdAt = $now
        SET s += row.props
        RETURN s.id = row.id AS isNew
        `,
        { rows, now }
      );
      const linked = await tx.run(
        `
        UNWIND $links AS link
        MATCH (s:Service { name: link.name })
        OPTIONAL MATCH (dep:Service { name: link.dependency })
        FOREACH (d IN CASE WHEN dep IS NULL THEN [] ELSE [dep] END |
          MERGE (s)-[:DEPENDS_ON]->(d)
        )
        RETURN link.name AS service, link.dependency AS dependency, dep IS NOT NULL AS found
        `,
        { links }
      );

      const created = saved.records.filter((r) => r.get('isNew')).length;
      const missing = linked.records.filter((r) => !r.get('found'));
      return {
        created,
        updated: saved.records.length - created,
        dependenciesLinked: linked.records.length - missing.length,
        errors: missing.map((r) => ({
          service: r.get('service'),
          error: `Dependency ${r.get('dependency')} is not a registered service`,
        })),
      };
    });
  } finally {
    await session.close();
  }
}

/**
 * Delete a :Service node and all its relationships.
 * Useful for cleanup and testing.
 */
export async function deleteService(id: string): Promise<boolean> {
  const query = `
    MATCH (s:Service { id: $id })
    DETACH DELETE s
    RETURN count(s) AS deleted
  `;

  const result = await executeQuery(query, { id });
  return (result.records[0]?.get('deleted') ?? 0) > 0;
}

// ─── Deployment Queries ───────────────────────────────────────────────────────

/**
 * Create or update a :Deployment node and link it to its :Service.
 *
 * MERGE is on (workflowRunId, serviceId) — this is the idempotency key.
 * Calling this twice with the same run + service is safe (no duplicates).
 *
 * The key must include serviceId: in a monorepo one workflow run can deploy
 * several services, and each needs its own Deployment node. Merging on
 * workflowRunId alone collapsed them into a single node owned by whichever
 * service was processed first.
 *
 * Relationship: (:Deployment)-[:DEPLOYED_TO]->(:Service)
 */
export async function createDeployment(input: CreateDeploymentInput): Promise<Deployment> {
  const id = uuidv4();

  const query = `
    MATCH (s:Service { id: $serviceId })
    MERGE (d:Deployment { workflowRunId: $workflowRunId, serviceId: $serviceId })
    ON CREATE SET
      d.id            = $id,
      d.workflowName  = $workflowName,
      d.branch        = $branch,
      d.status        = $status,
      d.conclusion    = $conclusion,
      d.triggeredBy   = $triggeredBy,
      d.startedAt     = $startedAt,
      d.completedAt   = $completedAt,
      d.duration      = $duration
    ON MATCH SET
      d.status        = $status,
      d.conclusion    = $conclusion,
      d.completedAt   = $completedAt,
      d.duration      = $duration
    MERGE (d)-[:DEPLOYED_TO]->(s)
    RETURN d
  `;

  // Calculate duration in seconds if completedAt is available
  const duration =
    input.completedAt && input.startedAt
      ? Math.round(
          (new Date(input.completedAt).getTime() -
            new Date(input.attemptStartedAt ?? input.startedAt).getTime()) /
            1000
        )
      : null;

  const result = await executeQuery(query, {
    id,
    workflowRunId: neo4j.int(input.workflowRunId),
    workflowName: input.workflowName,
    branch: input.branch,
    status: input.status,
    conclusion: input.conclusion ?? null,
    triggeredBy: input.triggeredBy,
    startedAt: input.startedAt,
    completedAt: input.completedAt ?? null,
    duration: toInt(duration),
    serviceId: input.serviceId,
  });

  return result.records[0].get('d').properties as Deployment;
}

/**
 * Fetch a single deployment by its internal id.
 */
export async function getDeploymentById(
  id: string
): Promise<DeploymentWithCommit | null> {
  const query = `
    MATCH (d:Deployment { id: $id })
    OPTIONAL MATCH (d)-[:BASED_ON]->(c:Commit)
    RETURN d, c
  `;

  const result = await executeQuery(query, { id });
  if (result.records.length === 0) return null;

  const row = result.records[0];
  return {
    ...(row.get('d').properties as Deployment),
    commit: row.get('c')?.properties ?? null,
  };
}

/**
 * Fetch paginated deployment history, optionally filtered by serviceId.
 */
export async function getDeployments(
  serviceId?: string,
  limit = 50,
  offset = 0,
  failedOnly = false
): Promise<DeploymentWithCommit[]> {
  const query = `
    MATCH (d:Deployment)
    WHERE ($serviceId IS NULL OR d.serviceId = $serviceId)
      AND (NOT $failedOnly OR d.conclusion IN ['failure', 'timed_out'])
    OPTIONAL MATCH (d)-[:BASED_ON]->(c:Commit)
    RETURN d, c
    ORDER BY d.startedAt DESC
    SKIP toInteger($offset)
    LIMIT toInteger($limit)
  `;

  const result = await executeQuery(query, {
    serviceId: serviceId ?? null,
    failedOnly,
    limit,
    offset,
  });

  return result.records.map((row) => ({
    ...(row.get('d').properties as Deployment),
    commit: row.get('c')?.properties ?? null,
  }));
}

/** Set properties on a deployment. A null value removes the property. */
export async function updateDeployment(
  id: string,
  props: Partial<Pick<Deployment, 'rcaStatus' | 'riskScore' | 'riskLevel' | 'riskMethod' | 'riskFactors'>>
): Promise<void> {
  await executeQuery('MATCH (d:Deployment { id: $id }) SET d += $props', { id, props });
}

/** What earlier deployments say about the risk of this one (see riskService). */
export interface RiskHistory {
  /** Finished deployments of the service, not counting this one. */
  deployments: number;
  /** Whether any of the service's last 5 finished deployments failed. */
  recentFailure: boolean;
  /** Changed files that were part of more than 2 failed deployments. */
  fragileFiles: string[];
}

export async function getRiskHistory(
  deployment: Pick<Deployment, 'id' | 'serviceId' | 'startedAt'>,
  paths: string[]
): Promise<RiskHistory> {
  const query = `
    CALL {
      MATCH (d:Deployment { serviceId: $serviceId, status: 'completed' })
      WHERE d.id <> $id AND d.startedAt <= $startedAt
      WITH d ORDER BY d.startedAt DESC
      WITH collect(d.conclusion) AS conclusions
      RETURN size(conclusions) AS deployments,
             any(c IN conclusions[0..5] WHERE c IN ['failure', 'timed_out']) AS recentFailure
    }
    CALL {
      MATCH (f:File)<-[:CHANGED_FILE]-(:Commit)<-[:BASED_ON]-(d:Deployment { serviceId: $serviceId })
      WHERE f.path IN $paths AND d.id <> $id AND d.conclusion IN ['failure', 'timed_out']
      WITH f.path AS path, count(DISTINCT d) AS failures
      WHERE failures > 2
      RETURN collect(path) AS fragileFiles
    }
    RETURN deployments, recentFailure, fragileFiles
  `;
  const { records } = await executeQuery(query, {
    id: deployment.id,
    serviceId: deployment.serviceId,
    startedAt: deployment.startedAt,
    paths,
  });
  return {
    deployments: records[0].get('deployments'),
    recentFailure: records[0].get('recentFailure'),
    fragileFiles: records[0].get('fragileFiles'),
  };
}

// ─── Commit Queries ───────────────────────────────────────────────────────────

/**
 * Create or retrieve a :Commit node and link it to its :Deployment.
 *
 * MERGE is on sha — the git commit hash is the natural unique key.
 * Links the commit to EVERY deployment of the run (one per matched service
 * in a monorepo).
 *
 * Relationship: (:Deployment)-[:BASED_ON]->(:Commit)
 */
export async function createCommit(
  input: CreateCommitInput,
  workflowRunId: number
): Promise<Commit> {
  const query = `
    MATCH (d:Deployment { workflowRunId: $workflowRunId })
    MERGE (c:Commit { sha: $sha })
    ON CREATE SET
      c.message     = $message,
      c.author      = $author,
      c.authorEmail = $authorEmail,
      c.timestamp   = $timestamp,
      c.repoUrl     = $repoUrl
    MERGE (d)-[:BASED_ON]->(c)
    RETURN c
  `;

  const result = await executeQuery(query, {
    sha: input.sha,
    message: input.message,
    author: input.author,
    authorEmail: input.authorEmail,
    timestamp: input.timestamp,
    repoUrl: input.repoUrl,
    workflowRunId: neo4j.int(workflowRunId),
  });

  return result.records[0].get('c').properties as Commit;
}

// ─── HealthCheck Queries ──────────────────────────────────────────────────────

/**
 * Persist a :HealthCheck node and link it to its :Service.
 * Called by the health worker every 60 seconds.
 *
 * Relationship: (:Service)-[:HAS_HEALTH]->(:HealthCheck)
 */
export async function createHealthCheck(
  serviceId: string,
  status: HealthStatus,
  statusCode: number | null,
  responseTimeMs: number | null,
  error: string | null
): Promise<HealthCheck> {
  const id = uuidv4();
  const checkedAt = new Date().toISOString();

  const query = `
    MATCH (s:Service { id: $serviceId })
    OPTIONAL MATCH (d:Deployment)-[:DEPLOYED_TO]->(s)
    WITH s, d
    ORDER BY d.startedAt DESC
    LIMIT 1
    CREATE (h:HealthCheck {
      id:             $id,
      serviceId:      $serviceId,
      status:         $status,
      statusCode:     $statusCode,
      responseTimeMs: $responseTimeMs,
      error:          $error,
      checkedAt:      $checkedAt
    })
    MERGE (s)-[:HAS_HEALTH]->(h)
    FOREACH (_ IN CASE WHEN d IS NULL THEN [] ELSE [1] END |
      MERGE (d)-[:HAS_HEALTH]->(h)
    )
    RETURN h
  `;

  const result = await executeQuery(query, {
    id,
    serviceId,
    status,
    statusCode: toInt(statusCode),
    responseTimeMs: toInt(responseTimeMs),
    error,
    checkedAt,
  });

  return result.records[0].get('h').properties as HealthCheck;
}

/**
 * Fetch the last N health checks for a given service, newest first.
 * Used by Abdul's health API route: GET /api/health-status/:serviceId
 */
export async function getHealthHistory(
  serviceId: string,
  limit = 10
): Promise<HealthCheck[]> {
  const query = `
    MATCH (s:Service { id: $serviceId })-[:HAS_HEALTH]->(h:HealthCheck)
    RETURN h
    ORDER BY h.checkedAt DESC
    LIMIT toInteger($limit)
  `;

  const result = await executeQuery(query, { serviceId, limit });
  return result.records.map((row) => row.get('h').properties as HealthCheck);
}

/** Health of a service since `since`, and the last status recorded before it. */
export interface HealthSince {
  total: number;
  healthy: number;
  firstAt: string | null;
  lastAt: string | null;
  statusBefore: HealthStatus | null;
}

export async function getHealthSince(serviceId: string, since: string): Promise<HealthSince> {
  const query = `
    MATCH (s:Service { id: $serviceId })
    CALL {
      WITH s
      OPTIONAL MATCH (s)-[:HAS_HEALTH]->(h:HealthCheck) WHERE h.checkedAt > $since
      RETURN count(h) AS total,
             count(CASE WHEN h.status = 'healthy' THEN 1 END) AS healthy,
             min(h.checkedAt) AS firstAt, max(h.checkedAt) AS lastAt
    }
    CALL {
      WITH s
      OPTIONAL MATCH (s)-[:HAS_HEALTH]->(b:HealthCheck) WHERE b.checkedAt <= $since
      RETURN b.status AS statusBefore ORDER BY b.checkedAt DESC LIMIT 1
    }
    RETURN total, healthy, firstAt, lastAt, statusBefore
  `;
  const { records } = await executeQuery(query, { serviceId, since });
  if (!records.length) {
    return { total: 0, healthy: 0, firstAt: null, lastAt: null, statusBefore: null };
  }
  return records[0].toObject() as HealthSince;
}

/** Health measured while a deployment was the newest one of its service. */
export interface DeploymentHealth {
  checks: number;
  healthyRate: number | null; // 0.0–1.0
  avgResponseMs: number | null;
}

export async function getDeploymentHealth(deploymentId: string): Promise<DeploymentHealth> {
  const query = `
    MATCH (d:Deployment { id: $deploymentId })
    OPTIONAL MATCH (d)-[:HAS_HEALTH]->(h:HealthCheck)
    RETURN count(h) AS checks,
           avg(CASE h.status WHEN 'healthy' THEN 1.0 ELSE 0.0 END) AS healthyRate,
           avg(h.responseTimeMs) AS avgResponseMs
  `;
  const { records } = await executeQuery(query, { deploymentId });
  const health = records[0].toObject() as DeploymentHealth;
  return health.checks ? health : { checks: 0, healthyRate: null, avgResponseMs: null };
}

/**
 * Flag a service as needing manual intervention for a deployment, or clear the
 * flag with null.
 *
 * @returns whether this changed anything, so the team is alerted only once
 */
export async function setIntervention(
  serviceId: string,
  deploymentId: string | null
): Promise<boolean> {
  const query = `
    MATCH (s:Service { id: $serviceId })
    WITH s, coalesce(s.interventionDeploymentId, '') <> coalesce($deploymentId, '') AS changed
    SET s.interventionDeploymentId = $deploymentId
    RETURN changed
  `;
  const { records } = await executeQuery(query, { serviceId, deploymentId });
  return records[0]?.get('changed') ?? false;
}

// ─── V2: Graph Intelligence Queries (RCA & Rollback) ──────────────────────────

/**
 * Create an :ErrorPattern node and link it to the :Deployment.
 * Relationship: (:Deployment)-[:CAUSED_ERROR]->(:ErrorPattern)
 */
export async function createErrorPattern(
  deploymentId: string,
  pattern: Omit<ErrorPattern, 'id' | 'detectedAt'>
): Promise<ErrorPattern> {
  const id = uuidv4();
  const detectedAt = new Date().toISOString();

  const query = `
    MATCH (d:Deployment { id: $deploymentId })
    CREATE (e:ErrorPattern {
      id: $id,
      type: $type,
      message: $message,
      severity: $severity,
      confidence: $confidence,
      detectedAt: $detectedAt
    })
    MERGE (d)-[:CAUSED_ERROR]->(e)
    RETURN e
  `;

  const result = await executeQuery(query, {
    deploymentId,
    id,
    type: pattern.type,
    message: pattern.message,
    severity: pattern.severity,
    confidence: pattern.confidence,
    detectedAt,
  });

  return result.records[0].get('e').properties as ErrorPattern;
}

/**
 * Replace a deployment's :ErrorPattern nodes with the given ones, atomically.
 * Re-running a workflow reuses the same :Deployment, so appending would leave
 * duplicates, or errors from an attempt that has since passed.
 */
export async function replaceErrorPatterns(
  deploymentId: string,
  patterns: Omit<ErrorPattern, 'id' | 'detectedAt'>[]
): Promise<void> {
  const detectedAt = new Date().toISOString();

  const query = `
    MATCH (d:Deployment { id: $deploymentId })
    OPTIONAL MATCH (d)-[:CAUSED_ERROR]->(old:ErrorPattern)
    DETACH DELETE old
    WITH DISTINCT d
    UNWIND $patterns AS pattern
    CREATE (d)-[:CAUSED_ERROR]->(e:ErrorPattern)
    SET e = pattern.props
    WITH e, pattern
    UNWIND pattern.relatedFiles AS path
    MERGE (f:File { path: path })
    MERGE (e)-[:RELATED_TO_FILE]->(f)
  `;

  await executeQuery(query, {
    deploymentId,
    patterns: patterns.map((p) => ({
      props: {
        id: uuidv4(),
        type: p.type,
        message: p.message,
        severity: p.severity,
        confidence: p.confidence,
        count: toInt(p.count ?? 1),
        detectedAt,
      },
      relatedFiles: p.relatedFiles ?? [],
    })),
  });
}

/**
 * Create a :File node and link it to the :Commit.
 * The change type lives on the relationship: the :File node is shared by every
 * commit that touches that path, and each may change it differently.
 * Relationship: (:Commit)-[:CHANGED_FILE { changeType }]->(:File)
 */
export async function createFileChange(
  commitSha: string,
  filePath: string,
  changeType: 'added' | 'modified' | 'deleted',
  lines: { additions?: number; deletions?: number } = {}
): Promise<File> {
  const query = `
    MATCH (c:Commit { sha: $commitSha })
    MERGE (f:File { path: $filePath })
    MERGE (c)-[r:CHANGED_FILE]->(f)
    SET r.changeType = $changeType, r.additions = $additions, r.deletions = $deletions
    RETURN f { .path, changeType: r.changeType } AS file
  `;

  const result = await executeQuery(query, {
    commitSha,
    filePath,
    changeType,
    additions: toInt(lines.additions),
    deletions: toInt(lines.deletions),
  });

  return result.records[0].get('file') as File;
}

/**
 * Find the most recent deployment for a service where conclusion = 'success'.
 */
export async function getLastHealthyDeployment(
  serviceId: string
): Promise<Deployment | null> {
  const query = `
    MATCH (d:Deployment { serviceId: $serviceId, conclusion: 'success' })
    RETURN d
    ORDER BY d.startedAt DESC
    LIMIT 1
  `;

  const result = await executeQuery(query, { serviceId });
  if (result.records.length === 0) return null;
  return result.records[0].get('d').properties as Deployment;
}

/**
 * Find the latest finished deployment of a service, i.e. the one that is
 * presumed live. Cancelled and skipped runs never deployed anything.
 */
export async function getCurrentDeployment(
  serviceId: string
): Promise<Deployment | null> {
  const query = `
    MATCH (d:Deployment { serviceId: $serviceId, status: 'completed' })
    WHERE d.conclusion IN ['success', 'failure', 'timed_out']
    RETURN d
    ORDER BY d.startedAt DESC
    LIMIT 1
  `;

  const result = await executeQuery(query, { serviceId });
  if (result.records.length === 0) return null;
  return result.records[0].get('d').properties as Deployment;
}

/**
 * Find the deployment to restore when `deploymentId` is failing: the most
 * recent success that started BEFORE it, from the same workflow and branch,
 * that was not itself rolled back.
 *
 * getLastHealthyDeployment() is not suitable here: a deployment whose pipeline
 * succeeded can still be the one that is unhealthy, and it would return itself.
 */
export async function getRollbackTarget(
  deploymentId: string
): Promise<Deployment | null> {
  const query = `
    MATCH (failing:Deployment { id: $deploymentId })
    MATCH (d:Deployment { serviceId: failing.serviceId, conclusion: 'success' })
    WHERE d.startedAt < failing.startedAt
      AND d.workflowName = failing.workflowName
      AND d.branch = failing.branch
      AND NOT EXISTS { (d)-[:TRIGGERED_ROLLBACK]->(:Rollback { status: 'triggered' }) }
    RETURN d
    ORDER BY d.startedAt DESC
    LIMIT 1
  `;

  const result = await executeQuery(query, { deploymentId });
  if (result.records.length === 0) return null;
  return result.records[0].get('d').properties as Deployment;
}

/**
 * Find a rollback that should stop another automatic one from firing:
 *  - any attempt for the service since `since` (cooldown), or
 *  - a successful trigger for this same failing deployment, at any time, or
 *  - the failing deployment IS a rollback: workflow_dispatch starts a new run,
 *    which shows up as a new deployment. Rolling it back again would loop.
 */
export async function getBlockingRollback(
  serviceId: string,
  deploymentId: string,
  since: string
): Promise<Rollback | null> {
  const query = `
    MATCH (failing:Deployment { id: $deploymentId })
    MATCH (d:Deployment { serviceId: $serviceId })-[:TRIGGERED_ROLLBACK]->(r:Rollback)
    WHERE r.triggeredAt >= $since
       OR (r.status = 'triggered' AND d.id = failing.id)
       OR (r.status = 'triggered' AND r.strategy = 'workflow_dispatch'
           AND datetime(failing.startedAt) >= datetime(r.triggeredAt) - duration('PT1M')
           AND datetime(failing.startedAt) <= datetime(r.triggeredAt) + duration('PT10M'))
    RETURN r
    ORDER BY r.triggeredAt DESC
    LIMIT 1
  `;

  const result = await executeQuery(query, { serviceId, deploymentId, since });
  if (result.records.length === 0) return null;
  return result.records[0].get('r').properties as Rollback;
}

/** A claim left behind by a crash stops counting after this long. */
const ROLLBACK_CLAIM_MS = 5 * 60 * 1000;

/**
 * Reserve a service for one automatic rollback decision. Health checks can
 * overlap each other and the analysis of a failed run; without this, two of
 * them could both see "no rollback yet" and start one each.
 *
 * @returns a token for releaseRollback(), or null if someone else is deciding
 */
export async function claimRollback(serviceId: string): Promise<string | null> {
  const token = uuidv4();
  // The first SET takes the write lock, so the claim is read only after any
  // competing transaction has finished
  const query = `
    MATCH (s:Service { id: $serviceId })
    SET s.rollbackLock = true
    WITH s
    WHERE s.rollbackClaim IS NULL OR s.rollbackClaimedAt < $staleBefore
    SET s.rollbackClaim = $token, s.rollbackClaimedAt = $now
    RETURN s.rollbackClaim AS token
  `;
  const { records } = await executeQuery(query, {
    serviceId,
    token,
    now: new Date().toISOString(),
    staleBefore: new Date(Date.now() - ROLLBACK_CLAIM_MS).toISOString(),
  });
  return records[0]?.get('token') ?? null;
}

export async function releaseRollback(serviceId: string, token: string): Promise<void> {
  await executeQuery(
    `MATCH (s:Service { id: $serviceId, rollbackClaim: $token })
     REMOVE s.rollbackClaim, s.rollbackClaimedAt, s.rollbackLock`,
    { serviceId, token }
  );
}

/**
 * Record a rollback attempt and link it to the failing :Deployment.
 * Relationships: (:Deployment)-[:TRIGGERED_ROLLBACK]->(:Rollback)-[:ROLLED_BACK_TO]->(:Deployment)
 */
export async function createRollback(
  rollbackData: Omit<Rollback, 'id' | 'triggeredAt'>
): Promise<Rollback> {
  const id = uuidv4();
  const triggeredAt = new Date().toISOString();

  const query = `
    MATCH (d:Deployment { id: $deploymentId })
    CREATE (r:Rollback {
      id: $id,
      deploymentId: $deploymentId,
      triggeredAt: $triggeredAt,
      trigger: $trigger,
      strategy: $strategy,
      targetDeploymentId: $targetDeploymentId,
      status: $status,
      reason: $reason
    })
    MERGE (d)-[:TRIGGERED_ROLLBACK]->(r)
    WITH d, r
    OPTIONAL MATCH (target:Deployment { id: $targetDeploymentId })
    FOREACH (t IN CASE WHEN target IS NULL THEN [] ELSE [target] END |
      MERGE (r)-[:ROLLED_BACK_TO]->(t)
    )
    FOREACH (_ IN CASE WHEN $status = 'triggered' THEN [1] ELSE [] END |
      SET d.rolledBackAt = $triggeredAt
    )
    RETURN r
  `;

  const result = await executeQuery(query, {
    deploymentId: rollbackData.deploymentId,
    targetDeploymentId: rollbackData.targetDeploymentId,
    id,
    triggeredAt,
    trigger: rollbackData.trigger,
    strategy: rollbackData.strategy,
    status: rollbackData.status,
    reason: rollbackData.reason ?? null,
  });

  return result.records[0].get('r').properties as Rollback;
}

/**
 * Fetch a deployment with its RCA data (ErrorPatterns, Commit, File changes)
 */
export async function getDeploymentWithRCA(
  deploymentId: string
): Promise<DeploymentWithRCA | null> {
  const query = `
    MATCH (d:Deployment { id: $deploymentId })
    OPTIONAL MATCH (d)-[:CAUSED_ERROR]->(e:ErrorPattern)
    OPTIONAL MATCH (d)-[:BASED_ON]->(c:Commit)
    OPTIONAL MATCH (c)-[change:CHANGED_FILE]->(f:File)
    RETURN d,
           collect(DISTINCT e {
             .*, relatedFiles: [(e)-[:RELATED_TO_FILE]->(rf:File) | rf.path]
           }) AS errorPatterns,
           c AS commit,
           collect(DISTINCT CASE WHEN f IS NULL THEN null ELSE
             f { .path, changeType: coalesce(change.changeType, f.changeType),
                 additions: change.additions, deletions: change.deletions }
           END) AS changedFiles
  `;

  const result = await executeQuery(query, { deploymentId });
  if (result.records.length === 0) return null;

  const row = result.records[0];
  const d = row.get('d').properties as Deployment;
  const commit = row.get('commit')?.properties as Commit ?? null;
  
  // Most certain cause first, and among equals the most severe
  const rank = { critical: 0, warning: 1, info: 2 };
  const errorPatterns = (row.get('errorPatterns') as ErrorPattern[])
    .sort((a, b) => b.confidence - a.confidence || rank[a.severity] - rank[b.severity]);
    
  const changedFiles = row.get('changedFiles') as File[];

  return {
    deployment: d,
    errorPatterns,
    commit,
    changedFiles
  };
}

/**
 * Fetch ordered deployment history for visualization.
 */
export async function getDeploymentChain(
  serviceId: string,
  limit: number = 10
): Promise<Deployment[]> {
  const query = `
    MATCH (d:Deployment { serviceId: $serviceId })
    RETURN d
    ORDER BY d.startedAt DESC
    LIMIT toInteger($limit)
  `;

  const result = await executeQuery(query, { serviceId, limit });
  return result.records.map(row => row.get('d').properties as Deployment);
}

/**
 * Services that would feel a failure of the given one: those that depend on it,
 * directly or through up to two others.
 */
export async function getDependentServices(serviceId: string): Promise<Service[]> {
  const query = `
    MATCH (s:Service { id: $serviceId })<-[:DEPENDS_ON*1..3]-(dep:Service)
    WHERE dep.id <> $serviceId
    WITH DISTINCT dep
    RETURN dep ORDER BY dep.name
  `;

  const result = await executeQuery(query, { serviceId });
  return result.records.map((row) => row.get('dep').properties as Service);
}

// ─── V3: Graph views ──────────────────────────────────────────────────────────

export interface Dependency {
  serviceId: string;
  dependsOn: string;
}

/** Every DEPENDS_ON relationship between services. */
export async function getDependencies(): Promise<Dependency[]> {
  const { records } = await executeQuery(`
    MATCH (s:Service)-[:DEPENDS_ON]->(d:Service)
    RETURN s.id AS serviceId, d.id AS dependsOn
    ORDER BY s.name, d.name
  `);
  return records.map((r) => r.toObject() as Dependency);
}

/**
 * Replace what a service depends on. Unknown ids and the service itself are
 * ignored.
 *
 * @returns the ids it now depends on, or null if there is no such service
 */
export async function setDependencies(serviceId: string, dependsOn: string[]): Promise<string[] | null> {
  const query = `
    MATCH (s:Service { id: $serviceId })
    OPTIONAL MATCH (s)-[old:DEPENDS_ON]->()
    DELETE old
    WITH DISTINCT s
    CALL {
      WITH s
      MATCH (d:Service) WHERE d.id IN $dependsOn AND d.id <> $serviceId
      CREATE (s)-[:DEPENDS_ON]->(d)
      RETURN collect(d.id) AS ids
    }
    RETURN ids
  `;
  const { records } = await executeQuery(query, { serviceId, dependsOn });
  return records[0]?.get('ids') ?? null;
}

/** Rollback attempts of a service's deployments, oldest first. */
export async function getRollbacks(serviceId: string): Promise<Rollback[]> {
  const { records } = await executeQuery(
    `MATCH (:Deployment { serviceId: $serviceId })-[:TRIGGERED_ROLLBACK]->(r:Rollback)
     RETURN r ORDER BY r.triggeredAt`,
    { serviceId }
  );
  return records.map((row) => row.get('r').properties as Rollback);
}
