import { HealthStatus } from "@/types/health";
import { DeploymentSummary, RiskLevel } from "@/types/rca";

type Tone = "ok" | "warn" | "bad" | "busy" | "off";

const RUNS: Record<string, [Tone, string]> = {
  success: ["ok", "Success"],
  failure: ["bad", "Failed"],
  timed_out: ["bad", "Timed out"],
  in_progress: ["busy", "Running"],
  cancelled: ["off", "Cancelled"],
  skipped: ["off", "Skipped"],
};

const HEALTH: Record<string, [Tone, string]> = {
  healthy: ["ok", "Healthy"],
  degraded: ["warn", "Degraded"],
  unhealthy: ["bad", "Down"],
};

const RISK: Record<RiskLevel, [Tone, string]> = {
  low: ["ok", "Low"],
  medium: ["warn", "Medium"],
  high: ["bad", "High"],
};

function Mark({ value }: { value: [Tone, string] }) {
  return <span className={`status ${value[0]}`}>{value[1]}</span>;
}

/** A finished run has a conclusion; a running one only has a status. */
export function RunStatus({ run }: { run: { conclusion?: string | null; status: string } }) {
  return <Mark value={RUNS[run.conclusion ?? run.status] ?? ["off", "Unknown"]} />;
}

export function Health({ status }: { status: HealthStatus["status"] | undefined }) {
  return <Mark value={HEALTH[status ?? ""] ?? ["off", "No data yet"]} />;
}

type Scored = Pick<DeploymentSummary, "riskScore" | "riskLevel" | "riskMethod" | "riskFactors">;

export function Risk({ of }: { of: Scored }) {
  if (of.riskScore === undefined || !of.riskLevel) return <span className="muted">Not scored</span>;
  return (
    <span title={of.riskFactors?.join("\n")}>
      <Mark value={RISK[of.riskLevel]} />{" "}
      <span className="muted">{of.riskScore.toFixed(2)}</span>
    </span>
  );
}

export function RiskLevelMark({ level }: { level: RiskLevel }) {
  return <Mark value={RISK[level]} />;
}
