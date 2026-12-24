"use client";

import { useEffect, useState } from "react";
import DeploymentTable, { DeploymentRow } from "@/components/DeploymentTable";
import { getDeployments, getServices } from "@/services/api";
import { Service } from "@/types/service";
import { errorText } from "@/utils/format";

const PAGE = 50;

export default function DeploymentsPage() {
  const [deployments, setDeployments] = useState<DeploymentRow[] | null>(null);
  const [names, setNames] = useState(new Map<string, string>());
  const [failedOnly, setFailedOnly] = useState(false);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getServices()
      .then((services: Service[]) => setNames(new Map(services.map((s) => [s.id, s.name]))))
      .catch(() => undefined); // names are only a label
  }, []);

  useEffect(() => {
    let current = true; // ignore a slow answer to an earlier filter
    getDeployments({ failed: failedOnly, limit: PAGE })
      .then((rows: DeploymentRow[]) => {
        if (!current) return;
        setDeployments(rows);
        setMore(rows.length === PAGE);
        setError(null);
      })
      .catch((err) => current && setError(errorText(err, "Could not load the deployments")));
    return () => {
      current = false;
    };
  }, [failedOnly]);

  async function loadMore() {
    try {
      const rows: DeploymentRow[] = await getDeployments({
        failed: failedOnly, limit: PAGE, offset: deployments?.length,
      });
      const known = new Set(deployments?.map((d) => d.id));
      setDeployments([...(deployments ?? []), ...rows.filter((d) => !known.has(d.id))]);
      setMore(rows.length === PAGE);
    } catch (err) {
      setError(errorText(err, "Could not load more deployments"));
    }
  }

  return (
    <>
      <div className="head">
        <div><h1>Deployments</h1></div>
        <label className="check">
          <input type="checkbox" checked={failedOnly} onChange={(e) => setFailedOnly(e.target.checked)} />
          Failed only
        </label>
      </div>

      {error && <p className="notice bad" role="alert">{error}</p>}
      {!error && !deployments && <p className="muted">Loading deployments…</p>}

      {deployments && (
        <section className="panel">
          {deployments.length === 0 ? (
            <p className="empty">
              {failedOnly ? "No failed deployments." : "No deployments yet. They appear here when a GitHub workflow runs."}
            </p>
          ) : (
            <DeploymentTable deployments={deployments} serviceNames={names} />
          )}
        </section>
      )}
      {more && <div><button type="button" onClick={loadMore}>Show older deployments</button></div>}
    </>
  );
}
