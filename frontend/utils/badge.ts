import { HealthStatus } from "@/types/health";

export function getBadge(conclusion: string | null, status: string) {
  // A finished run has a conclusion; a running one only has a status
  switch (conclusion ?? status) {
    case "success":
      return "🟢 Success";
    case "failure":
      return "🔴 Failure";
    case "in_progress":
      return "🟡 In Progress";
    case "timed_out":
      return "🔴 Timed Out";
    case "skipped":
      return "⚪ Skipped";
    case "cancelled":
      return "⚫ Cancelled";
    default:
      return "⚪ Unknown";
  }
}

export function getHealthBadge(status: HealthStatus["status"] | undefined) {
  switch (status) {
    case "healthy":
      return "🟢 Healthy";
    case "degraded":
      return "🟡 Degraded";
    case "unhealthy":
      return "🔴 Down";
    default:
      return "⚪ Unknown";
  }
}
