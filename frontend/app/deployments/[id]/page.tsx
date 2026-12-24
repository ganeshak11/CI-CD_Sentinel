"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import Navbar from "@/components/Navbar";
import LogViewer from "@/components/LogViewer";
import RiskBadge from "@/components/RiskBadge";
import RollbackConsole from "@/components/RollbackConsole";
import { getDeploymentRCA, getServices } from "@/services/api";
import { RCAResult, Severity } from "@/types/rca";
import { Service } from "@/types/service";
import { getBadge } from "@/utils/badge";

const REFRESH_MS = 10000;

const card = "border rounded p-4 shadow";
const severityColor: Record<Severity, string> = {
  critical: "var(--red)",
  warning: "var(--yellow)",
  info: "var(--gray)",
};

export default function DeploymentDetail() {
  const { id } = useParams<{ id: string }>();
  const [rca, setRca] = useState<RCAResult | null>(null);
  const [serviceName, setServiceName] = useState("Unknown service");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await getDeploymentRCA(id);
      setRca(result);
      setError(null);

      // The RCA response has only the service id, so look up its name
      const services: Service[] = await getServices().catch(() => []);
      const service = services.find((s) => s.id === result.deployment.serviceId);
      if (service) setServiceName(service.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load deployment");
    }
  }, [id]);

  // Keeps running deployments, pending analysis and rollbacks up to date
  useEffect(() => {
    load();
    const interval = setInterval(load, REFRESH_MS);
    return () => clearInterval(interval);
  }, [load]);

  return (
    <>
      <Navbar />

      <div className="p-6">
        <h1 className="text-2xl font-bold mb-4">Deployment Details</h1>

        {error && <p style={{ color: "var(--red)" }}>Error: {error}</p>}
        {!error && !rca && <p>Loading...</p>}

        {rca && (
          <>
            <div className={card}>
              <h2 className="font-bold text-lg">{serviceName}</h2>
              <p>Branch: {rca.deployment.branch}</p>
              <p>Commit: {rca.commit?.sha.slice(0, 7) ?? "Not available"}</p>
              <p>
                Status: {getBadge(rca.deployment.conclusion, rca.deployment.status)}
                {rca.deployment.rolledBackAt &&
                  `, rolled back ${new Date(rca.deployment.rolledBackAt).toLocaleString()}`}
              </p>
              <p>
                Duration:{" "}
                {rca.deployment.duration == null
                  ? "Not finished"
                  : `${rca.deployment.duration} seconds`}
              </p>
              <p>Risk: <RiskBadge deployment={rca.deployment} details /></p>
              <p>
                <Link href={`/deployments/${id}/compare`}>Compare with the last working deployment</Link>
              </p>
            </div>

            {rca.summary.recommendation && (
              <div className={card}>
                <h2 className="font-bold text-lg">
                  Recommendation: {rca.summary.recommendation === "rollback" ? "Roll back" : "Fix and redeploy"}
                </h2>
                <p>Confidence: {rca.summary.confidence}%</p>
                <p>{rca.summary.suggestedAction}</p>
              </div>
            )}

            <h2 className="font-bold text-lg mt-2">Error Patterns</h2>
            {rca.errorPatterns.length === 0 && (
              <p>
                {rca.summary.status === "pending"
                  ? "Analyzing the logs..."
                  : rca.summary.status === "unavailable"
                    ? "The logs could not be fetched, so there is no analysis."
                    : "No error patterns found."}
              </p>
            )}
            {rca.errorPatterns.map((pattern) => (
              <div key={pattern.id} className={card}>
                <h2 style={{ color: severityColor[pattern.severity] }}>
                  {pattern.type} ({pattern.severity}, {pattern.count ?? 1}x)
                </h2>
                <label>
                  Confidence: {Math.round(pattern.confidence * 100)}%{" "}
                  <progress value={pattern.confidence} max={1} />
                </label>
                <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                  {pattern.message}
                </pre>
                {!!pattern.relatedFiles?.length && (
                  <p>Related files changed here: {pattern.relatedFiles.join(", ")}</p>
                )}
              </div>
            ))}

            <h2 className="font-bold text-lg mt-2">Changed Files</h2>
            {rca.changedFiles.length === 0 ? (
              <p>No changed files recorded.</p>
            ) : (
              <ul style={{ paddingLeft: 24 }}>
                {rca.changedFiles.map((file) => (
                  <li key={file.path}>
                    <strong>{file.changeType}</strong> {file.path}
                    {file.additions != null && ` (+${file.additions}, -${file.deletions ?? 0})`}
                  </li>
                ))}
              </ul>
            )}

            {rca.commit && (
              <div className={card}>
                <h2 className="font-bold text-lg">Commit {rca.commit.sha.slice(0, 7)}</h2>
                <p>{rca.commit.message}</p>
                <p>Author: {rca.commit.author}</p>
                <p>{new Date(rca.commit.timestamp).toLocaleString()}</p>
              </div>
            )}
            {/* A new key reloads the logs once the run or its analysis has finished */}
            <LogViewer
              key={`${rca.deployment.status}-${rca.summary.status}`}
              deploymentId={id}
            />
            <RollbackConsole deploymentId={id} onTriggered={load} />
          </>
        )}
      </div>
    </>
  );
}