import {
  DeploymentComparison,
  DeploymentLogs,
  DeploymentSummary,
  RCAResult,
  RedeployResult,
  Rollback,
  RollbackPreview,
} from "@/types/rca";
import { Service } from "@/types/service";

const API_URL = process.env.NEXT_PUBLIC_API_URL;

export async function getServices() {
  const response = await fetch(`${API_URL}/api/services`);

  if (!response.ok) {
    throw new Error("Failed to fetch services");
  }

  const json = await response.json();
  return json.data || [];
}

export async function getDeployments(serviceId?: string) {
  const url = serviceId
    ? `${API_URL}/api/deployments?serviceId=${serviceId}`
    : `${API_URL}/api/deployments`;

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error("Failed to fetch deployments");
  }

  const json = await response.json();
  return json.data || [];
}

export async function getHealthStatus() {
  const response = await fetch(
    `${API_URL}/api/health-status`
  );

  if (!response.ok) {
    throw new Error("Failed to fetch health status");
  }

  const json = await response.json();
  return json.data || [];
}

export async function createService(data: {
  name: string;
  repoUrl: string;
  pathFilter?: string;
  healthEndpoint: string;
  environment: string;
  rollbackStrategy?: string;
}) {
  const response = await fetch(
    `${API_URL}/api/services`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
    }
  );

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    console.error("Backend validation error:", errorData);
    throw new Error(
      errorData.details
        ? JSON.stringify(errorData.details)
        : errorData.error || "Failed to create service"
    );
  }

  const json = await response.json();
  return json.data;
}

// V2: shared request helper for the deployment endpoints
async function deploymentRequest<T>(path: string, method: "GET" | "POST" = "GET"): Promise<T> {
  const response = await fetch(`${API_URL}/api/deployments/${path}`, { method });
  const json = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(json.error || `Request failed (${response.status})`);
  }

  return json.data;
}

export function getDeploymentRCA(id: string) {
  return deploymentRequest<RCAResult>(`${id}/rca`);
}

/** Newest failed or timed out deployments of all services. */
export function getRecentFailures(limit = 5) {
  return deploymentRequest<DeploymentSummary[]>(`?failed=true&limit=${limit}`);
}

/** Compare with another deployment, by default the last working one. */
export function compareDeployments(id: string, previousId = "last-working") {
  return deploymentRequest<DeploymentComparison>(`${id}/compare/${previousId}`);
}

export function getDeploymentLogs(id: string) {
  return deploymentRequest<DeploymentLogs>(`${id}/logs`);
}

export function getRollbackPreview(id: string) {
  return deploymentRequest<RollbackPreview>(`${id}/rollback-preview`);
}

export function triggerRollback(id: string) {
  return deploymentRequest<Rollback>(`${id}/rollback`, "POST");
}

export function triggerRedeploy(id: string) {
  return deploymentRequest<RedeployResult>(`${id}/redeploy`, "POST");
}
