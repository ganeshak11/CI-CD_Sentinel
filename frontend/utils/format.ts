export function timeAgo(date: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

export const dateTime = (date: string) =>
  new Date(date).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Neo4j omits the duration until the run has finished. */
export function duration(seconds: number | null | undefined) {
  if (seconds == null) return "Not finished";
  if (seconds < 60) return `${seconds} s`;
  const rest = seconds % 60;
  return `${Math.floor(seconds / 60)} min${rest ? ` ${rest} s` : ""}`;
}

export const shortSha = (sha: string | undefined) => sha?.slice(0, 7) ?? "Not available";

export const errorText = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback;

const ERROR_NAMES: Record<string, string> = {
  build_failure: "Build failure",
  test_failure: "Test failure",
  oom_kill: "Out of memory",
  timeout: "Timeout",
  missing_secret: "Missing secret",
  network_error: "Network error",
  dependency_conflict: "Dependency conflict",
  lint_error: "Lint error",
};

export const errorName = (type: string) => ERROR_NAMES[type] ?? type;
