"use client";

import { useEffect, useState } from "react";
import { getDeploymentLogs } from "@/services/api";

function lineColor(line: string) {
  if (/error|fail|exception|fatal/i.test(line)) return "var(--red)";
  if (/warn|timeout|timed out/i.test(line)) return "var(--yellow)";
  return "inherit";
}

export default function LogViewer({ deploymentId }: { deploymentId: string }) {
  const [lines, setLines] = useState<string[]>([]);
  const [message, setMessage] = useState("Loading logs...");
  const [copyLabel, setCopyLabel] = useState("Copy Logs");

  useEffect(() => {
    async function load() {
      try {
        const logs = await getDeploymentLogs(deploymentId);
        setLines(logs.lines);
        setMessage(logs.lines.length ? "" : logs.message ?? "No logs available.");
      } catch (err) {
        setMessage(err instanceof Error ? err.message : "Failed to load logs");
      }
    }

    load();
  }, [deploymentId]);

  async function copyLogs() {
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopyLabel("Copied");
    } catch {
      setCopyLabel("Copy failed");
    }
  }

  return (
    <div className="border rounded p-4 shadow">
      <h2 className="font-bold text-lg">Logs</h2>
      {message && <p>{message}</p>}

      {lines.length > 0 && (
        <>
          <button type="button" onClick={copyLogs}>
            {copyLabel}
          </button>
          <pre style={{ background: "#000", padding: 12, maxHeight: 320, overflow: "auto" }}>
            {lines.map((line, index) => (
              <div key={index} style={{ color: lineColor(line) }}>
                {line}
              </div>
            ))}
          </pre>
        </>
      )}
    </div>
  );
}