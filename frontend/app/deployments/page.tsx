"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Navbar from "@/components/Navbar";
import { getDeployments } from "@/services/api";
import { CommitInfo, DeploymentSummary } from "@/types/rca";
import RiskBadge from "@/components/RiskBadge";
import { getBadge } from "@/utils/badge";

type DeploymentRow = DeploymentSummary & { commit: CommitInfo | null };

export default function DeploymentsPage() {
  const [deployments, setDeployments] = useState<DeploymentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    async function load() {
      try {
        setDeployments(await getDeployments());
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load deployments");
      } finally {
        setLoading(false);
      }
    }

    load();
  }, []);

  if (loading) {
    return <p>Loading...</p>;
  }

  return (
    <>
      <Navbar />

      <div className="p-6">
        <h1 className="text-2xl font-bold mb-4">Deployments</h1>

        {error && <p style={{ color: "var(--red)" }}>Error: {error}</p>}

        <table className="w-full border">
          <thead>
            <tr>
              <th>ID</th>
              <th>Branch</th>
              <th>Commit</th>
              <th>Status</th>
              <th>Started</th>
              <th>Duration</th>
              <th>Risk</th>
            </tr>
          </thead>
          <tbody>
            {deployments.map((deployment) => (
              <tr
                key={deployment.id}
                className="cursor-pointer border"
                onClick={() => router.push(`/deployments/${deployment.id}`)}
              >
                <td>{deployment.id}</td>
                <td>{deployment.branch}</td>
                <td>{deployment.commit?.sha.slice(0, 7) ?? "-"}</td>
                <td>
                  {getBadge(deployment.conclusion, deployment.status)}
                  {deployment.rolledBackAt && " (rolled back)"}
                </td>
                <td>{new Date(deployment.startedAt).toLocaleString()}</td>
                <td>{deployment.duration == null ? "-" : `${deployment.duration}s`}</td>
                <td><RiskBadge deployment={deployment} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}