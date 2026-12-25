import { DeploymentAnalysis, DeploymentSummary, CommitInfo, Rollback } from "@/types/rca";
import { HealthStatus } from "@/types/health";

export interface GraphService {
  id: string;
  name: string;
  environment: string;
  health: HealthStatus["status"] | null;
  affects: string[]; // ids of services that feel its failure, at any distance
}

export interface ServiceGraph {
  services: GraphService[];
  dependencies: { serviceId: string; dependsOn: string }[];
}

type DeploymentWithCommit = DeploymentSummary & { commit: CommitInfo | null };

export interface DeploymentChain {
  service: { id: string; name: string };
  deployments: DeploymentWithCommit[]; // oldest first
  rollbacks: Rollback[];
}

export interface FailureChain extends DeploymentAnalysis {
  rollbacks: (Rollback & { target: DeploymentWithCommit | null })[];
  affectedServices: { id: string; name: string }[];
}
