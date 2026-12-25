"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Health, Risk, RunStatus } from "@/components/Status";
import { getRecentFailures, getServices } from "@/services/api";
import { DeploymentSummary } from "@/types/rca";
import { Service } from "@/types/service";
import { timeAgo } from "@/utils/format";

const REFRESH_MS = 30000;

function headline(services: Service[]) {
  if (services.length === 0) return "No services yet";
  const troubled = services.filter(
    (s) => s.interventionDeploymentId || ["degraded", "unhealthy"].includes(s.latestHealth?.status ?? "")
  ).length;
  if (troubled) return `${troubled} of ${services.length} services need${troubled === 1 ? "s" : ""} attention`;
  const unknown = services.filter((s) => !s.latestHealth).length;
  if (unknown) return `No known problems, ${unknown} not checked yet`;
  return services.length === 1 ? "The service is healthy" : `All ${services.length} services are healthy`;
}

export default function Dashboard() {
  const [services, setServices] = useState<Service[] | null>(null);
  const [failures, setFailures] = useState<DeploymentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      // Independent requests: one failing must not hide the other's data
      const [serviceResult, failureResult] = await Promise.allSettled([getServices(), getRecentFailures()]);
      const errors: string[] = [];
      if (serviceResult.status === "fulfilled") setServices(serviceResult.value);
      else errors.push("Could not load the services.");
      if (failureResult.status === "fulfilled") setFailures(failureResult.value);
      else errors.push("Could not load recent failures.");
      setError(errors.length ? `${errors.join(" ")} Trying again shortly.` : null);
      setLoading(false);
    }

    load();
    const interval = setInterval(load, REFRESH_MS);
    return () => clearInterval(interval);
  }, []);

  if (loading) return <p className="muted">Loading services…</p>;

  return (
    <>
      <div className="head">
        <div>
          <h1>{services ? headline(services) : "Services unavailable"}</h1>
          <p>Health is checked every minute.</p>
        </div>
        <Link className="button primary" href="/services/discover">Add services</Link>
      </div>

      {error && <p className="notice bad" role="alert">{error}</p>}

      {services && (
        <section className="panel">
          <header><h2>Services</h2></header>
          {services.length === 0 ? (
            <p className="empty">
              Add your first service to start tracking its deployments and health.
            </p>
          ) : (
            <table>
              <thead>
                <tr><th>Service</th><th>Health</th><th>Last deployment</th><th>Risk</th></tr>
              </thead>
              <tbody>
                {services.map(({ latestDeployment: deployment, latestHealth: health, ...service }) => (
                  <tr key={service.id}>
                    <td data-l="Service">
                      <div>
                        <Link className="title" href={`/services/${service.id}`}>{service.name}</Link>
                        <span className="sub">{service.repoUrl}, {service.environment}</span>
                      </div>
                    </td>
                    <td data-l="Health">
                      <div>
                        <Health status={health?.status} />
                        {service.interventionDeploymentId ? (
                          <span className="sub" style={{ color: "var(--bad)" }}>
                            Needs a manual fix
                          </span>
                        ) : health ? (
                          <span className="sub">
                            {health.error ?? `${Math.round(health.responseTimeMs ?? 0)} ms`}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td data-l="Last deployment">
                      {deployment ? (
                        <div>
                          <Link href={`/deployments/${deployment.id}`}><RunStatus run={deployment} /></Link>
                          <span className="sub">{deployment.branch}, {timeAgo(deployment.startedAt)}</span>
                        </div>
                      ) : (
                        <span className="muted">None yet</span>
                      )}
                    </td>
                    <td data-l="Risk">{deployment ? <Risk of={deployment} /> : <span className="muted">–</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      <section className="panel">
        <header>
          <h2>Recent failures</h2>
          <Link href="/deployments">All deployments</Link>
        </header>
        {failures === null ? (
          <p className="empty">Recent failures are unavailable.</p>
        ) : failures.length === 0 ? (
          <p className="empty">No failed deployments.</p>
        ) : (
          <ul className="rows">
            {failures.map((failure) => (
              <li key={failure.id} className="spread">
                <span>
                  <Link href={`/deployments/${failure.id}`}>
                    {services?.find((s) => s.id === failure.serviceId)?.name ?? "Unknown service"} on {failure.branch}
                  </Link>{" "}
                  <span className="muted">{timeAgo(failure.startedAt)}</span>
                </span>
                <RunStatus run={failure} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
