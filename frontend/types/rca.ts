// Shapes of the V2 responses from the backend (see backend/src/types/deployment.types.ts)

export type Severity = "critical" | "warning" | "info";
export type RiskLevel = "low" | "medium" | "high";

export interface ErrorPattern {
  id: string;
  type: string;
  message: string;
  severity: Severity;
  confidence: number; // 0.0 to 1.0
  detectedAt: string;
}

export interface ChangedFile {
  path: string;
  changeType: "added" | "modified" | "deleted";
}

export interface CommitInfo {
  sha: string;
  message: string;
  author: string;
  timestamp: string;
}

export interface DeploymentSummary {
  id: string;
  serviceId: string;
  workflowName: string;
  branch: string;
  status: "in_progress" | "completed";
  conclusion: "success" | "failure" | "cancelled" | "timed_out" | "skipped" | null;
  triggeredBy: string;
  startedAt: string;
  completedAt: string | null;
  duration?: number | null; // seconds; Neo4j omits it until the run finishes
}

export interface RCAResult {
  deployment: DeploymentSummary;
  errorPatterns: ErrorPattern[];
  commit: CommitInfo | null;
  changedFiles: ChangedFile[];
}

export interface DeploymentLogs {
  lines: string[];
  count?: number;
  message?: string; // sent when no logs are cached
}

export interface RollbackPreview {
  targetDeployment: DeploymentSummary;
  dependentServices: { id: string; name: string }[];
  riskLevel: RiskLevel;
  reason: string;
}

export interface Rollback {
  id: string;
  deploymentId: string;
  targetDeploymentId: string;
  triggeredAt: string;
  trigger: "automatic" | "manual";
  strategy: "rerun" | "workflow_dispatch";
  status: "pending" | "triggered" | "failed";
}

export interface RedeployResult {
  deploymentId: string;
  triggeredAt: string;
  status: "triggered";
}