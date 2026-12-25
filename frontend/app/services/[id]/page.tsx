"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Dependencies from "@/components/Dependencies";
import DeploymentTable from "@/components/DeploymentTable";
import { Health } from "@/components/Status";
import { DeploymentRow, getDeployments, getHealthHistory, getService } from "@/services/api";
import { HealthStatus } from "@/types/health";
import { Service } from "@/types/service";
import { dateTime, errorText, timeAgo } from "@/utils/format";

export default function ServicePage() {
  const { id } = useParams<{ id: string }>();
  const [service, setService] = useState<Service | null>(null);
  const [checks, setChecks] = useState<HealthStatus[]>([]);
  const [deployments, setDeployments] = useState<DeploymentRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      try {
        const [found, history, rows] = await Promise.all([
          getService(id), getHealthHistory(id), getDeployments({ serviceId: id, limit: 20 }),
        ]);
        setService(found);
        setChecks([...history].reverse()); // oldest first, like a timeline
        setDeployments(rows);
        setError(null);
      } catch (err) {
        setError(errorText(err, "Could not load the service"));
      }
    }

    load();
    const interval = setInterval(load, 30000);
    return () => clearInterval(interval);
  }, [id]);

  if (!service) {
    return error ? <p className="notice bad" role="alert">{error}</p> : <p className="muted">Loading service…</p>;
  }

  const slowest = Math.max(1, ...checks.map((c) => c.responseTimeMs ?? 0));
  const latest = checks[checks.length - 1];

  return (
    <>
      <div className="head">
        <div>
          <h1>{service.name}</h1>
          <p>{service.repoUrl}, {service.environment}</p>
        </div>
        <Health status={service.latestHealth?.status} />
      </div>

      {error && <p className="notice bad" role="alert">{error}</p>}
      {service.interventionDeploymentId && (
        <p className="notice bad">
          This service is failing and has no earlier healthy deployment to roll back to. It needs a manual fix.
        </p>
      )}

      <div className="columns">
        <section className="panel">
          <header>
            <h2>Deployments</h2>
          </header>
          {deployments.length === 0 ? (
            <p className="empty">No deployments yet. They appear here when a GitHub workflow runs.</p>
          ) : (
            <DeploymentTable deployments={deployments} />
          )}
        </section>

        <div className="stackwrap">
          <section className="panel">
            <header><h2>Response time</h2></header>
            <div className="body">
              {checks.length === 0 ? (
                <p className="muted">The first check runs within a minute.</p>
              ) : (
                <>
                  <div className="bars" role="img" aria-label={`Last ${checks.length} health checks`}>
                    {checks.map((c) => (
                      <span
                        key={c.checkedAt}
                        className={c.status}
                        style={{ height: `${((c.responseTimeMs ?? 0) / slowest) * 100}%` }}
                        title={`${dateTime(c.checkedAt)}: ${c.error ?? `${Math.round(c.responseTimeMs ?? 0)} ms`}`}
                      />
                    ))}
                  </div>
                  <p className="small muted">
                    Last {checks.length} checks, slowest {Math.round(slowest)} ms. Latest {timeAgo(latest.checkedAt)}:{" "}
                    {latest.error ?? `${Math.round(latest.responseTimeMs ?? 0)} ms`}.
                  </p>
                </>
              )}
            </div>
          </section>

          <Dependencies key={id} serviceId={id} />

          <section className="panel">
            <header><h2>Settings</h2></header>
            <dl className="list body">
              <dt>Health URL</dt><dd>{service.healthEndpoint}</dd>
              <dt>Path filter</dt><dd>{service.pathFilter || "Whole repository"}</dd>
              <dt>Rollback</dt>
              <dd>{service.rollbackStrategy === "workflow_dispatch" ? "Start workflow with a commit" : "Re-run the last good workflow"}</dd>
            </dl>
          </section>
        </div>
      </div>
    </>
  );
}
