"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import LogViewer from "@/components/LogViewer";
import RollbackConsole from "@/components/RollbackConsole";
import { Risk, RiskLevelMark, RunStatus } from "@/components/Status";
import { getDeploymentRCA, getService } from "@/services/api";
import { RCAResult, Severity } from "@/types/rca";
import { dateTime, duration, errorName, errorText, shortSha, timeAgo } from "@/utils/format";

const REFRESH_MS = 10000;

const SEVERITY: Record<Severity, [string, string]> = {
  critical: ["bad", "Critical"],
  warning: ["warn", "Warning"],
  info: ["off", "Info"],
};

const CHANGE = { added: "Added", modified: "Modified", deleted: "Deleted" };

export default function DeploymentDetail() {
  const { id } = useParams<{ id: string }>();
  const [rca, setRca] = useState<RCAResult | null>(null);
  const [serviceName, setServiceName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [actions, setActions] = useState(0); // counts rollbacks and redeploys, to reload after each

  // Keeps running deployments, pending analysis and rollbacks up to date
  useEffect(() => {
    async function load() {
      try {
        const result = await getDeploymentRCA(id);
        setRca(result);
        setError(null);
        // The RCA response has only the service id
        const service = await getService(result.deployment.serviceId).catch(() => null);
        if (service) setServiceName(service.name);
      } catch (err) {
        setError(errorText(err, "Could not load the deployment"));
      }
    }

    load();
    const interval = setInterval(load, REFRESH_MS);
    return () => clearInterval(interval);
  }, [id, actions]);

  if (!rca) {
    return error ? <p className="notice bad" role="alert">{error}</p> : <p className="muted">Loading deployment…</p>;
  }

  const { deployment, commit, errorPatterns, changedFiles, summary } = rca;
  const failed = deployment.conclusion === "failure" || deployment.conclusion === "timed_out";

  return (
    <>
      <div className="head">
        <div>
          <h1>{commit?.message.split("\n")[0] || deployment.workflowName}</h1>
          <p>
            <Link href={`/services/${deployment.serviceId}`}>{serviceName ?? "Service"}</Link>, deployed{" "}
            {timeAgo(deployment.startedAt)} by {deployment.triggeredBy}
          </p>
        </div>
        <div className="actions">
          <Link className="button" href={`/graph?service=${deployment.serviceId}&deployment=${id}`}>See in graph</Link>
          {failed && (
            <Link className="button" href={`/deployments/${id}/compare`}>Compare with last working</Link>
          )}
        </div>
      </div>

      {error && <p className="notice bad" role="alert">{error}</p>}

      <dl className="panel facts">
        <div>
          <dt>Status</dt>
          <dd><RunStatus run={deployment} /></dd>
        </div>
        <div><dt>Commit</dt><dd className="mono">{shortSha(commit?.sha)}</dd></div>
        <div><dt>Branch</dt><dd>{deployment.branch}</dd></div>
        <div><dt>Duration</dt><dd>{duration(deployment.duration)}</dd></div>
        <div><dt>Risk</dt><dd><Risk of={deployment} /></dd></div>
        {deployment.rolledBackAt && (
          <div><dt>Rolled back</dt><dd>{dateTime(deployment.rolledBackAt)}</dd></div>
        )}
      </dl>

      <div className="columns">
        <div className="stackwrap">
          {summary.recommendation && (
            <section className="panel body advice">
              <h2>{deployment.rolledBackAt
                  ? "Rolled back, now fix the cause"
                  : summary.recommendation === "rollback"
                    ? "Roll back this deployment"
                    : "Fix and redeploy"}</h2>
              <p>{summary.suggestedAction}</p>
              <p className="muted small">Based on the most serious error, {summary.confidence}% confidence.</p>
            </section>
          )}

          {(failed || errorPatterns.length > 0) && (
            <section className="panel">
              <header><h2>What went wrong</h2></header>
              {errorPatterns.length === 0 ? (
                <p className="empty">
                  {summary.status === "pending"
                    ? "Reading the logs. This usually takes a few seconds."
                    : summary.status === "unavailable"
                      ? "The logs could not be fetched from GitHub, so there is no analysis."
                      : "The logs contain no known error pattern. Check them below."}
                </p>
              ) : (
                <ul className="rows">
                  {errorPatterns.map((pattern) => (
                    <li key={pattern.id}>
                      <div className="spread">
                        <h3>{errorName(pattern.type)}</h3>
                        <span className={`status ${SEVERITY[pattern.severity][0]}`}>{SEVERITY[pattern.severity][1]}</span>
                      </div>
                      <p className="muted small">
                        Found {pattern.count ?? 1} time{(pattern.count ?? 1) === 1 ? "" : "s"},{" "}
                        {Math.round(pattern.confidence * 100)}% confidence
                      </p>
                      <pre className="quote">{pattern.message}</pre>
                      {!!pattern.relatedFiles?.length && (
                        <p className="small" style={{ marginTop: 8 }}>
                          Changed here and mentioned in the error: <code>{pattern.relatedFiles.join(", ")}</code>
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {/* A new key reloads the logs once the run or its analysis has finished */}
          <LogViewer key={`${deployment.status}-${summary.status}`} deploymentId={id} failed={failed} />
        </div>

        <div className="stackwrap">
          <RollbackConsole deploymentId={id} onTriggered={() => setActions((n) => n + 1)} />

          <section className="panel">
            <header>
              <h2>Changed files</h2>
              {changedFiles.length > 0 && <p>{changedFiles.length}</p>}
            </header>
            {changedFiles.length === 0 ? (
              <p className="empty">No file list recorded.</p>
            ) : (
              <ul className="rows">
                {changedFiles.map((file) => (
                  <li key={file.path}>
                    <code>{file.path}</code>
                    <div className="spread small">
                      <span className="muted">{CHANGE[file.changeType]}</span>
                      {file.additions != null && (
                        <span className="mono">
                          <span className="plus">+{file.additions}</span>{" "}
                          <span className="minus">−{file.deletions ?? 0}</span>
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {deployment.riskLevel && (
            <section className="panel">
              <header><h2>Risk</h2><RiskLevelMark level={deployment.riskLevel} /></header>
              <div className="body">
                <ul>{deployment.riskFactors?.map((factor) => <li key={factor}>{factor}</li>)}</ul>
                <p className="small muted">
                  {deployment.riskMethod === "graph-enhanced"
                    ? "Scored from the change and this service's history."
                    : "Scored from the change only. History counts from 10 deployments on."}
                </p>
              </div>
            </section>
          )}

          {commit && (
            <section className="panel">
              <header><h2>Commit</h2></header>
              <dl className="list body">
                <dt>Author</dt><dd>{commit.author}</dd>
                <dt>Date</dt><dd>{dateTime(commit.timestamp)}</dd>
                <dt>SHA</dt><dd><code>{commit.sha}</code></dd>
              </dl>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
