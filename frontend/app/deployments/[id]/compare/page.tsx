"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import Navbar from "@/components/Navbar";
import RiskBadge from "@/components/RiskBadge";
import { compareDeployments } from "@/services/api";
import { ComparedDeployment, DeploymentComparison } from "@/types/rca";
import { getBadge } from "@/utils/badge";

const card = "border rounded p-4 shadow";

function diffColor(line: string) {
  if (line.startsWith("+")) return "var(--green)";
  if (line.startsWith("-")) return "var(--red)";
  if (line.startsWith("@@")) return "var(--accent-cyan)";
  return "inherit";
}

function Side({ title, data }: { title: string; data: ComparedDeployment }) {
  const { deployment, commit, health } = data;
  return (
    <div className={card}>
      <h2 className="font-bold text-lg">
        <Link href={`/deployments/${deployment.id}`}>{title}</Link>
      </h2>
      <p>Status: {getBadge(deployment.conclusion, deployment.status)}</p>
      <p>Commit: {commit ? `${commit.sha.slice(0, 7)} by ${commit.author}` : "Not available"}</p>
      <p>{commit?.message}</p>
      <p>Started: {new Date(deployment.startedAt).toLocaleString()}</p>
      <p>Risk: <RiskBadge deployment={deployment} /></p>
      <p>
        Health:{" "}
        {health.checks === 0
          ? "No checks"
          : `${Math.round((health.healthyRate ?? 0) * 100)}% of ${health.checks} checks healthy`}
      </p>
      <p>
        Average response:{" "}
        {health.avgResponseMs === null ? "Not available" : `${Math.round(health.avgResponseMs)} ms`}
      </p>
    </div>
  );
}

export default function ComparePage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<DeploymentComparison | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    compareDeployments(id)
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to compare"));
  }, [id]);

  return (
    <>
      <Navbar />

      <div className="p-6">
        <h1 className="text-2xl font-bold mb-4">Compare Deployments</h1>
        <p><Link href={`/deployments/${id}`}>Back to the deployment</Link></p>

        {error && <p style={{ color: "var(--red)" }}>Error: {error}</p>}
        {!error && !data && <p>Loading...</p>}

        {data && (
          <>
            <div className="grid md:grid-cols-3 gap-4">
              <Side title="Last working" data={data.previous} />
              <Side title="This deployment" data={data.current} />
            </div>

            <h2 className="font-bold text-lg mt-2">New Errors</h2>
            {data.newErrorPatterns.length === 0 ? (
              <p>No new error patterns.</p>
            ) : (
              <ul style={{ paddingLeft: 24 }}>
                {data.newErrorPatterns.map((e) => (
                  <li key={e.id}>
                    <strong>{e.type}</strong> ({e.count ?? 1}x): {e.message}
                  </li>
                ))}
              </ul>
            )}

            <h2 className="font-bold text-lg mt-2">What Changed</h2>
            {data.diff === null && <p>The diff could not be loaded from GitHub.</p>}
            {data.diff?.length === 0 && <p>No files changed.</p>}
            {data.diff?.map((file) => (
              <details key={file.path} open={data.suspectFiles.includes(file.path)}>
                <summary style={{ cursor: "pointer", overflowWrap: "anywhere" }}>
                  <strong>{file.changeType}</strong> {file.path} (+{file.additions ?? 0}, -
                  {file.deletions ?? 0})
                  {data.suspectFiles.includes(file.path) && (
                    <span style={{ color: "var(--red)" }}> ⚠️ mentioned in the errors</span>
                  )}
                </summary>
                {file.patch === null ? (
                  <p>No text diff (binary, renamed or very large file).</p>
                ) : (
                  <pre style={{ background: "#000", padding: 12, maxHeight: 400, overflow: "auto" }}>
                    {file.patch.split("\n").map((line, index) => (
                      <div key={index} style={{ color: diffColor(line) }}>{line || " "}</div>
                    ))}
                  </pre>
                )}
              </details>
            ))}
          </>
        )}
      </div>
    </>
  );
}
