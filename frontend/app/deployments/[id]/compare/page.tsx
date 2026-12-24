"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Risk, RunStatus } from "@/components/Status";
import { compareDeployments } from "@/services/api";
import { ComparedDeployment, DeploymentComparison } from "@/types/rca";
import { dateTime, errorName, errorText, shortSha } from "@/utils/format";

function diffClass(line: string) {
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "del";
  return line.startsWith("@@") ? "hunk" : undefined;
}

function Side({ title, data }: { title: string; data: ComparedDeployment }) {
  const { deployment, commit, health } = data;
  return (
    <section className="panel">
      <header>
        <h2>{title}</h2>
        <RunStatus run={deployment} />
      </header>
      <dl className="list body">
        <dt>Change</dt>
        <dd>
          <Link href={`/deployments/${deployment.id}`}>
            {commit?.message.split("\n")[0] || deployment.workflowName}
          </Link>
        </dd>
        <dt>Commit</dt>
        <dd>{commit ? <><code>{shortSha(commit.sha)}</code> by {commit.author}</> : "Not available"}</dd>
        <dt>Started</dt><dd>{dateTime(deployment.startedAt)}</dd>
        <dt>Risk</dt><dd><Risk of={deployment} /></dd>
        <dt>Health</dt>
        <dd>
          {health.checks === 0
            ? "Not checked"
            : `Healthy in ${Math.round((health.healthyRate ?? 0) * 100)}% of ${health.checks} checks`}
        </dd>
        <dt>Response</dt>
        <dd>{health.avgResponseMs === null ? "Not measured" : `${Math.round(health.avgResponseMs)} ms on average`}</dd>
      </dl>
    </section>
  );
}

export default function ComparePage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<DeploymentComparison | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    compareDeployments(id)
      .then(setData)
      .catch((err) => setError(errorText(err, "Could not compare the deployments")));
  }, [id]);

  return (
    <>
      <div className="head">
        <div><h1>What changed since it last worked</h1></div>
        <Link className="button" href={`/deployments/${id}`}>Back to the deployment</Link>
      </div>

      {error && <p className="notice bad" role="alert">{error}</p>}
      {!error && !data && <p className="muted">Comparing…</p>}

      {data && (
        <>
          <div className="halves">
            <Side title="Last working" data={data.previous} />
            <Side title="This deployment" data={data.current} />
          </div>

          <section className="panel">
            <header><h2>New errors</h2></header>
            {data.newErrorPatterns.length === 0 ? (
              <p className="empty">No new error patterns.</p>
            ) : (
              <ul className="rows">
                {data.newErrorPatterns.map((e) => (
                  <li key={e.id}>
                    <h3>{errorName(e.type)}</h3>
                    <pre className="quote">{e.message}</pre>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel">
            <header>
              <h2>Files</h2>
              {data.diff && <p>{data.diff.length} changed</p>}
            </header>
            {data.diff === null && <p className="empty">The diff could not be loaded from GitHub. Reload the page to try again.</p>}
            {data.diff?.length === 0 && <p className="empty">No files changed.</p>}
            {data.diff?.map((file) => (
              <details key={file.path} open={data.suspectFiles.includes(file.path) || data.diff!.length <= 3}>
                <summary>
                  <code>{file.path}</code>{" "}
                  <span className="mono">
                    <span className="plus">+{file.additions ?? 0}</span>{" "}
                    <span className="minus">−{file.deletions ?? 0}</span>
                  </span>
                  {data.suspectFiles.includes(file.path) && (
                    <> <span className="status bad">Mentioned in the errors</span></>
                  )}
                </summary>
                {file.patch === null ? (
                  <p className="empty">No text diff: the file is binary, renamed or very large.</p>
                ) : (
                  <pre className="code">
                    {file.patch.split("\n").map((line, index) => (
                      <div key={index} className={diffClass(line)}>{line || " "}</div>
                    ))}
                  </pre>
                )}
              </details>
            ))}
          </section>
        </>
      )}
    </>
  );
}
