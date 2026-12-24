import Link from "next/link";
import { Risk, RunStatus } from "@/components/Status";
import { CommitInfo, DeploymentSummary } from "@/types/rca";
import { dateTime, duration, shortSha, timeAgo } from "@/utils/format";

export type DeploymentRow = DeploymentSummary & { commit: CommitInfo | null };

/** Without `serviceNames` (on a service's own page) the service column is left out. */
export default function DeploymentTable({
  deployments,
  serviceNames,
}: {
  deployments: DeploymentRow[];
  serviceNames?: Map<string, string>;
}) {
  return (
    <table>
      <thead>
        <tr>
          <th>Commit</th>
          {serviceNames && <th>Service</th>}
          <th>Status</th>
          <th>Risk</th>
          <th>Started</th>
          <th>Duration</th>
        </tr>
      </thead>
      <tbody>
        {deployments.map((d) => (
          <tr key={d.id}>
            <td data-l="Commit">
              <div>
                <Link className="title" href={`/deployments/${d.id}`}>
                  {d.commit?.message.split("\n")[0] || d.workflowName}
                </Link>
                <span className="sub">
                  <span className="mono">{shortSha(d.commit?.sha)}</span> on {d.branch}
                </span>
              </div>
            </td>
            {serviceNames && (
              <td data-l="Service">
                <Link href={`/services/${d.serviceId}`}>{serviceNames.get(d.serviceId) ?? "Unknown"}</Link>
              </td>
            )}
            <td data-l="Status">
              <div>
                <RunStatus run={d} />
                {d.rolledBackAt && <span className="sub">Rolled back</span>}
              </div>
            </td>
            <td data-l="Risk"><Risk of={d} /></td>
            <td data-l="Started" className="nowrap" title={dateTime(d.startedAt)}>{timeAgo(d.startedAt)}</td>
            <td data-l="Duration" className="nowrap">{duration(d.duration)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
