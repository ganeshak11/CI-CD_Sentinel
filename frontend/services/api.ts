import {
  DeploymentComparison,
  DeploymentLogs,
  DeploymentSummary,
  RCAResult,
  RedeployResult,
  Rollback,
  RollbackPreview,
} from "@/types/rca";
import { HealthStatus } from "@/types/health";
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

export async function getDeployments({
  serviceId,
  failed,
  limit,
  offset,
}: { serviceId?: string; failed?: boolean; limit?: number; offset?: number } = {}) {
  const query = new URLSearchParams();
  if (serviceId) query.set("serviceId", serviceId);
  if (failed) query.set("failed", "true");
  if (limit) query.set("limit", String(limit));
  if (offset) query.set("offset", String(offset));
  const response = await fetch(`${API_URL}/api/deployments?${query}`);

  if (!response.ok) {
    throw new Error("Failed to fetch deployments");
  }

  const json = await response.json();
  return json.data || [];
}

export async function getService(id: string): Promise<Service> {
  const response = await fetch(`${API_URL}/api/services/${id}`);
  if (!response.ok) {
    throw new Error(response.status === 404 ? "Service not found" : "Failed to fetch the service");
  }
  return (await response.json()).data;
}

/** The last 10 health checks, newest first. */
export async function getHealthHistory(serviceId: string): Promise<HealthStatus[]> {
  const response = await fetch(`${API_URL}/api/health-status/${serviceId}`);
  if (!response.ok) throw new Error("Failed to fetch the health history");
  return (await response.json()).data;
}

export async function createService(data: {
  name: string;
  repoUrl: string;
  pathFilter?: string;
  healthEndpoint: string;
  environment: string;
  rollbackStrategy?: string;
  dependencies?: string[];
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
    throw new Error(
      errorData.details
        ? Object.values(errorData.details as Record<string, string[]>).flat().join(". ")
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
