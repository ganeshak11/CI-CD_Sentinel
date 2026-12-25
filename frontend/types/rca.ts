// Shapes of the V2 responses from the backend (see backend/src/types/deployment.types.ts)

export type Severity = "critical" | "warning" | "info";
export type RiskLevel = "low" | "medium" | "high";
export type RcaStatus = "pending" | "complete" | "unavailable";

export interface ErrorPattern {
  id: string;
  type: string;
  message: string;
  severity: Severity;
  confidence: number; // 0.0 to 1.0
  detectedAt: string;
  count?: number;
  relatedFiles?: string[];
}

export interface ChangedFile {
  path: string;
  changeType: "added" | "modified" | "deleted";
  additions?: number | null;
  deletions?: number | null;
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
  rcaStatus?: RcaStatus | null; // only set for failed runs
  riskScore?: number; // 0.0 to 1.0
  riskLevel?: RiskLevel;
  riskMethod?: "heuristic" | "graph-enhanced";
  riskFactors?: string[];
  rolledBackAt?: string | null;
}

export interface DeploymentAnalysis {
  deployment: DeploymentSummary;
  errorPatterns: ErrorPattern[];
  commit: CommitInfo | null;
  changedFiles: ChangedFile[];
}

export interface RCAResult extends DeploymentAnalysis {
  summary: {
    status: RcaStatus | null;
    confidence: number | null; // 0 to 100
    recommendation: "rollback" | "fix" | null;
    suggestedAction: string | null;
  };
}

export interface ComparedDeployment extends DeploymentAnalysis {
  health: { checks: number; healthyRate: number | null; avgResponseMs: number | null };
}

export interface DeploymentComparison {
  current: ComparedDeployment;
  previous: ComparedDeployment;
  diff: (ChangedFile & { patch: string | null })[] | null; // null: GitHub had no diff
  newErrorPatterns: ErrorPattern[];
  suspectFiles: string[];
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