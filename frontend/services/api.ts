import { DeploymentChain, FailureChain, ServiceGraph } from "@/types/graph";
import { HealthStatus } from "@/types/health";
import {
  CommitInfo,
  DeploymentComparison,
  DeploymentLogs,
  DeploymentSummary,
  RCAResult,
  RedeployResult,
  Rollback,
  RollbackPreview,
} from "@/types/rca";
import { Service } from "@/types/service";

export type DeploymentRow = DeploymentSummary & { commit: CommitInfo | null };

/** Every call goes through here. Without a session, the browser goes to the login page. */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/${path}`, init);
  const json = await response.json().catch(() => ({}));

  if (response.status === 401 && window.location.pathname !== "/login") {
    const here = window.location.pathname + window.location.search;
    // This is no component, so there is no router to use
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(`/login?next=${encodeURIComponent(here)}`);
    return new Promise<T>(() => undefined); // the page is being left, so never settle
  }
  if (!response.ok) {
    // Validation errors come per field
    const details = json.details && Object.values(json.details as Record<string, string[]>).flat().join(". ");
    throw new Error(details || json.error || `Request failed (${response.status})`);
  }
  return json.data;
}

export const getUser = () => request<{ login: string }>("auth/me");

export const logout = () => request<void>("auth/logout", { method: "POST" });

export const getServices = () => request<Service[]>("services");

export const getService = (id: string) => request<Service>(`services/${id}`);

export function createService(data: {
  name: string;
  repoUrl: string;
  pathFilter?: string;
  healthEndpoint: string;
  environment: string;
  rollbackStrategy?: string;
  dependencies?: string[];
}) {
  return request<Service>("services", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

/** Replace what a service depends on. */
export const setDependencies = (id: string, dependsOn: string[]) =>
  request<{ dependsOn: string[] }>(`services/${id}/dependencies`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dependsOn }),
  });

export const getServiceGraph = () => request<ServiceGraph>("graph/service-dependencies");

export const getDeploymentChain = (serviceId: string) =>
  request<DeploymentChain>(`graph/deployment-chain/${serviceId}`);

export const getFailureChain = (deploymentId: string) =>
  request<FailureChain>(`graph/failure-chain/${deploymentId}`);

export interface Repository {
  fullName: string;
  description: string | null;
  private: boolean;
  tracked: boolean;
}

/** GitHub repositories that Sentinel's token can see. */
export const discoverRepositories = () => request<Repository[]>("services/discover");

/** The last 10 health checks, newest first. */
export const getHealthHistory = (serviceId: string) => request<HealthStatus[]>(`health-status/${serviceId}`);

export function getDeployments({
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
  return request<DeploymentRow[]>(`deployments?${query}`);
}

/** Newest failed or timed out deployments of all services. */
export const getRecentFailures = (limit = 5) => getDeployments({ failed: true, limit });

/** Compare with another deployment, by default the last working one. */
export const compareDeployments = (id: string, previousId = "last-working") =>
  request<DeploymentComparison>(`deployments/${id}/compare/${previousId}`);

export const getDeploymentRCA = (id: string) => request<RCAResult>(`deployments/${id}/rca`);

export const getDeploymentLogs = (id: string) => request<DeploymentLogs>(`deployments/${id}/logs`);

export const getRollbackPreview = (id: string) => request<RollbackPreview>(`deployments/${id}/rollback-preview`);

export const triggerRollback = (id: string) =>
  request<Rollback>(`deployments/${id}/rollback`, { method: "POST" });

export const triggerRedeploy = (id: string) =>
  request<RedeployResult>(`deployments/${id}/redeploy`, { method: "POST" });
