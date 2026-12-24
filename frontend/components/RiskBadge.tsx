import { DeploymentSummary } from "@/types/rca";

const label = { low: "🟢 Low", medium: "🟡 Medium", high: "🔴 High" };

type Risk = Pick<DeploymentSummary, "riskScore" | "riskLevel" | "riskMethod" | "riskFactors">;

/** Risk level and score; `details` also lists what contributed to it. */
export default function RiskBadge({ deployment, details }: { deployment: Risk; details?: boolean }) {
  const { riskScore, riskLevel, riskMethod, riskFactors } = deployment;
  if (riskScore === undefined || !riskLevel) return <>-</>;

  return (
    <span title={riskFactors?.join("\n")}>
      {label[riskLevel]} ({riskScore.toFixed(2)}, {riskMethod})
      {details && !!riskFactors?.length && `: ${riskFactors.join("; ")}`}
    </span>
  );
}
