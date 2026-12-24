"use client";

import { useEffect, useState } from "react";
import { getDeploymentLogs } from "@/services/api";

type Level = "error" | "warning" | "other";

function lineLevel(line: string): Level {
  // "0 errors" and "no failures" are good news
  const text = line.replace(/\b(0|no)\s+(errors?|failures?|failed|warnings?)\b/gi, "");
  if (/error|\bERR!|fail|exception|fatal|out of memory|oomkilled|\bkilled\b|ECONNREFUSED|ENOTFOUND/i.test(text)) {
    return "error";
  }
  if (/warn|timeout|timed out/i.test(text)) return "warning";
  return "other";
}

const levelColor: Record<Level, string> = {
  error: "var(--red)",
  warning: "var(--yellow)",
  other: "inherit",
};

export default function LogViewer({ deploymentId }: { deploymentId: string }) {
  const [lines, setLines] = useState<string[]>([]);
  const [message, setMessage] = useState("Loading logs...");
  const [keyword, setKeyword] = useState("");
  const [level, setLevel] = useState<Level | "all">("all");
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

  const visible = lines.filter(
    (line) =>
      (level === "all" || lineLevel(line) === level) &&
      line.toLowerCase().includes(keyword.toLowerCase())
  );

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
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
            <button type="button" onClick={copyLogs}>
              {copyLabel}
            </button>
            <input
              aria-label="Filter logs by keyword"
              placeholder="Filter by keyword"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              style={{ width: 220 }}
            />
            <select
              aria-label="Filter logs by level"
              value={level}
              onChange={(e) => setLevel(e.target.value as Level | "all")}
              style={{ width: 160 }}
            >
              <option value="all">All levels</option>
              <option value="error">Errors</option>
              <option value="warning">Warnings</option>
            </select>
          </div>
          {visible.length === 0 && <p>No lines match the filter.</p>}
          <pre style={{ background: "#000", padding: 12, maxHeight: 320, overflow: "auto" }}>
            {visible.map((line, index) => (
              <div key={index} style={{ color: levelColor[lineLevel(line)] }}>
                {line}
              </div>
            ))}
          </pre>
        </>
      )}
    </div>
  );
}