// ─── Service ────────────────────────────────────────────────────────────────

export type RollbackStrategy = 'rerun' | 'workflow_dispatch';

export interface Service {
  id: string;
  name: string;
  repoUrl: string;           // org/repo format (matches GitHub repository.full_name)
  healthEndpoint: string;
  environment: string;        // e.g. "production" | "staging"
  pathFilter: string;         // glob pattern for monorepo support, empty string = match all
  rollbackStrategy: RollbackStrategy;
  createdAt: string;          // ISO timestamp
  /** Set while a deployment needs rolling back but has no safe target. */
  interventionDeploymentId?: string | null;
}

export interface CreateServiceInput {
  name: string;
  repoUrl: string;            // org/repo format (e.g. "ganeshak11/CI-CD_Sentinel")
  healthEndpoint: string;
  environment?: string;
  pathFilter?: string;        // optional glob for monorepos (e.g. "services/payment/**")
  dependencies?: string[];    // names of other services this depends on → creates DEPENDS_ON edges
  rollbackStrategy?: RollbackStrategy;
}

// ─── Bulk Import ─────────────────────────────────────────────────────────────

/** Shape of a single service entry in sentinel-services.yml */
export interface BulkServiceConfig {
  name: string;
  repo: string;               // org/repo format
  health_url: string;
  environment?: string;
  path_filter?: string;
  dependencies?: string[];
  rollback_strategy?: RollbackStrategy;
}

/** Result returned by bulkCreateServices() */
export interface BulkImportResult {
  created: number;
  updated: number;
  dependenciesLinked: number;
  errors: Array<{ service: string; error: string }>;
}

// ─── Deployment ──────────────────────────────────────────────────────────────

export type DeploymentStatus = 'in_progress' | 'completed';
export type DeploymentConclusion =
  | 'success'
  | 'failure'
  | 'cancelled'
  | 'timed_out'
  | 'skipped'
  | null;

export interface Deployment {
  id: string;
  workflowRunId: number;
  workflowName: string;
  branch: string;
  status: DeploymentStatus;
  conclusion: DeploymentConclusion;
  triggeredBy: string;  // GitHub actor login
  startedAt: string;    // ISO timestamp
  completedAt: string | null;
  duration: number | null; // seconds
  serviceId: string;
  /** Only set for failed runs. */
  rcaStatus?: RcaStatus | null;
  riskScore?: number;      // 0.0–1.0
  riskLevel?: RiskLevel;
  riskMethod?: 'heuristic' | 'graph-enhanced';
  riskFactors?: string[];
  rolledBackAt?: string | null;
}

export type RcaStatus = 'pending' | 'complete' | 'unavailable';
export type RiskLevel = 'low' | 'medium' | 'high';

export interface CreateDeploymentInput {
  workflowRunId: number;
  workflowName: string;
  branch: string;
  status: DeploymentStatus;
  conclusion: DeploymentConclusion;
  triggeredBy: string;
  startedAt: string;
  /** Start of the current attempt; later than startedAt for a re-run. */
  attemptStartedAt?: string;
  completedAt?: string | null;
  serviceId: string;
  commitSha: string;
}

// ─── Commit ───────────────────────────────────────────────────────────────────

export interface Commit {
  sha: string;
  message: string;
  author: string;
  authorEmail: string;
  timestamp: string; // ISO timestamp
  repoUrl: string;
}

export interface CreateCommitInput {
  sha: string;
  message: string;
  author: string;
  authorEmail: string;
  timestamp: string;
  repoUrl: string;
}

// ─── HealthCheck ─────────────────────────────────────────────────────────────

export type HealthStatus = 'healthy' | 'degraded' | 'unhealthy' | 'unknown';

export interface HealthCheck {
  id: string;
  serviceId: string;
  status: HealthStatus;
  statusCode: number | null;
  responseTimeMs: number | null;
  error: string | null;
  checkedAt: string; // ISO timestamp
}

// ─── RCA & Analytics (V2) ─────────────────────────────────────────────────────

export interface ErrorPattern {
  id: string;
  type:
    | 'build_failure'
    | 'test_failure'
    | 'oom_kill'
    | 'timeout'
    | 'missing_secret'
    | 'network_error'
    | 'dependency_conflict'
    | 'lint_error';
  message: string;
  severity: 'critical' | 'warning' | 'info';
  confidence: number;
  detectedAt: string;
  /** How many log lines matched. */
  count?: number;
  /** Files changed by this deployment that the log mentions next to the error. */
  relatedFiles?: string[];
}

export interface File {
  path: string;
  changeType: 'added' | 'modified' | 'deleted';
  additions?: number;
  deletions?: number;
}

export interface Rollback {
  id: string;
  deploymentId: string;        // the failing deployment being rolled back
  triggeredAt: string;
  trigger: 'automatic' | 'manual';
  strategy: 'rerun' | 'workflow_dispatch';
  targetDeploymentId: string;  // the healthy deployment being restored
  status: 'pending' | 'triggered' | 'failed';
  reason?: string;
}

// ─── Query results ───────────────────────────────────────────────────────────

export interface ServiceWithHealth extends Service {
  latestDeployment: Deployment | null;
  latestHealth: HealthCheck | null;
}

export interface DeploymentWithCommit extends Deployment {
  commit: Commit | null;
}

export interface DeploymentWithRCA {
  deployment: Deployment;
  errorPatterns: ErrorPattern[];
  commit: Commit | null;
  changedFiles: File[];
}
