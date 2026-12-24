"use client";

import { useEffect, useRef, useState } from "react";
import { getDeploymentLogs } from "@/services/api";
import { errorText } from "@/utils/format";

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

export default function LogViewer({ deploymentId, failed }: { deploymentId: string; failed: boolean }) {
  const [lines, setLines] = useState<string[]>([]);
  const [message, setMessage] = useState("Loading logs…");
  const [keyword, setKeyword] = useState("");
  const [level, setLevel] = useState<Level | "all">("all");
  const [copyLabel, setCopyLabel] = useState("Copy");
  const box = useRef<HTMLPreElement>(null);

  useEffect(() => {
    getDeploymentLogs(deploymentId)
      .then((logs) => {
        setLines(logs.lines);
        setMessage(
          logs.lines.length
            ? ""
            : failed
              ? "The logs are no longer cached. Sentinel keeps them for an hour."
              : "Logs are only kept for failed deployments."
        );
      })
      .catch((err) => setMessage(errorText(err, "Could not load the logs")));
  }, [deploymentId, failed]);

  // Open at the last error, which usually says what failed; cleanup steps follow it
  useEffect(() => {
    if (!box.current) return;
    const errors = box.current.querySelectorAll<HTMLElement>(".error");
    const last = errors[errors.length - 1];
    box.current.scrollTop = last ? last.offsetTop - box.current.offsetTop - 240 : box.current.scrollHeight;
  }, [lines]);

  const visible = lines.filter(
    (line) =>
      (level === "all" || lineLevel(line) === level) && line.toLowerCase().includes(keyword.toLowerCase())
  );

  async function copyLogs() {
    try {
      await navigator.clipboard.writeText(visible.join("\n"));
      setCopyLabel("Copied");
    } catch {
      setCopyLabel("Copy failed");
    }
    setTimeout(() => setCopyLabel("Copy"), 2000);
  }

  return (
    <section className="panel">
      <header>
        <h2>Logs</h2>
        {lines.length > 0 && (
          <div className="filters">
            <input
              type="search"
              aria-label="Search logs"
              placeholder="Search logs"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
            <select
              aria-label="Log level"
              value={level}
              onChange={(e) => setLevel(e.target.value as Level | "all")}
            >
              <option value="all">All lines</option>
              <option value="error">Errors</option>
              <option value="warning">Warnings</option>
            </select>
            <button type="button" onClick={copyLogs}>{copyLabel}</button>
          </div>
        )}
      </header>
      {message ? (
        <p className="empty">{message}</p>
      ) : visible.length === 0 ? (
        <p className="empty">No lines match.</p>
      ) : (
        <pre className="code" ref={box} tabIndex={0}>
          {visible.map((line, index) => (
            <div key={index} className={lineLevel(line)}>{line}</div>
          ))}
        </pre>
      )}
    </section>
  );
}
