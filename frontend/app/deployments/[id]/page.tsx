"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Navbar from "@/components/Navbar";
import LogViewer from "@/components/LogViewer";
import RollbackConsole from "@/components/RollbackConsole";
import { getDeploymentRCA, getServices } from "@/services/api";
import { RCAResult, Severity } from "@/types/rca";
import { Service } from "@/types/service";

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

  useEffect(() => {
    async function load() {
      try {
        const result = await getDeploymentRCA(id);
        setRca(result);

        // The RCA response has only the service id, so look up its name
        const services: Service[] = await getServices().catch(() => []);
        const service = services.find((s) => s.id === result.deployment.serviceId);
        if (service) setServiceName(service.name);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load deployment");
      }
    }

    load();
  }, [id]);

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
              <p>Status: {rca.deployment.conclusion ?? rca.deployment.status}</p>
              <p>
                Duration:{" "}
                {rca.deployment.duration === null
                  ? "Not finished"
                  : `${rca.deployment.duration} seconds`}
              </p>
            </div>

            <h2 className="font-bold text-lg mt-2">Error Patterns</h2>
            {rca.errorPatterns.length === 0 && <p>No error patterns found.</p>}
            {rca.errorPatterns.map((pattern) => (
              <div key={pattern.id} className={card}>
                <h2 style={{ color: severityColor[pattern.severity] }}>
                  {pattern.type} ({pattern.severity})
                </h2>
                <label>
                  Confidence: {Math.round(pattern.confidence * 100)}%{" "}
                  <progress value={pattern.confidence} max={1} />
                </label>
                <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                  {pattern.message}
                </pre>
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
<LogViewer deploymentId={id} />
<RollbackConsole deploymentId={id} />
          </>
        )}
      </div>
    </>
  );
}