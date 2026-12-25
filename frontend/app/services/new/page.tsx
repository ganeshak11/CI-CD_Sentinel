"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createService, getServices } from "@/services/api";
import { Service } from "@/types/service";
import { errorText } from "@/utils/format";

export default function NewService() {
  const router = useRouter();
  const [services, setServices] = useState<Service[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getServices().then(setServices).catch(() => undefined); // only fills an optional field
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "").trim();
    setError(null);

    // Saving an existing name would overwrite that service
    if (services.some((s) => s.name === text("name"))) {
      setError(`A service named "${text("name")}" already exists.`);
      return;
    }

    setSaving(true);
    try {
      await createService({
        name: text("name"),
        // People paste the address from the browser; the API wants owner/name
        repoUrl: text("repoUrl").replace(/^https?:\/\/github\.com\//, "").replace(/(\.git)?\/?$/, ""),
        healthEndpoint: text("healthEndpoint"),
        environment: text("environment"),
        pathFilter: text("pathFilter"),
        rollbackStrategy: text("rollbackStrategy"),
        dependencies: data.getAll("dependencies").map(String),
      });
      router.push("/services/setup-webhook");
    } catch (err) {
      setError(errorText(err, "Could not add the service"));
      setSaving(false);
    }
  }

  return (
    <>
      <div className="head">
        <div><h1>Add a service</h1></div>
        <Link className="button" href="/services/discover">Choose from GitHub</Link>
      </div>
      {error && <p className="notice bad" role="alert">{error}</p>}

      <form className="panel body" onSubmit={handleSubmit}>
        <div className="field">
          <label htmlFor="name">Name</label>
          <input id="name" name="name" required />
        </div>
        <div className="field">
          <label htmlFor="repoUrl">GitHub repository</label>
          <input id="repoUrl" name="repoUrl" required aria-describedby="repo-help" />
          <small id="repo-help">For example acme/payments, or its full address.</small>
        </div>
        <div className="field">
          <label htmlFor="healthEndpoint">Health URL</label>
          <input id="healthEndpoint" name="healthEndpoint" type="url" required aria-describedby="health-help" />
          <small id="health-help">Checked every minute. It must be reachable from the Sentinel server.</small>
        </div>
        <div className="field">
          <label htmlFor="environment">Environment</label>
          <select id="environment" name="environment" defaultValue="production">
            <option value="production">Production</option>
            <option value="staging">Staging</option>
            <option value="development">Development</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="rollbackStrategy">Rollback method</label>
          <select id="rollbackStrategy" name="rollbackStrategy" aria-describedby="rollback-help">
            <option value="rerun">Re-run the last good workflow</option>
            <option value="workflow_dispatch">Start the workflow with a commit</option>
          </select>
          <small id="rollback-help">Starting with a commit needs a rollback_sha input in the workflow.</small>
        </div>
        <div className="field">
          <label htmlFor="pathFilter">Path filter (optional)</label>
          <input id="pathFilter" name="pathFilter" aria-describedby="path-help" />
          <small id="path-help">For a repository with several services, for example services/payments/**</small>
        </div>
        {services.length > 0 && (
          <fieldset>
            <legend>Depends on (optional)</legend>
            {services.map((s) => (
              <label key={s.id} className="check">
                <input type="checkbox" name="dependencies" value={s.name} /> {s.name}
              </label>
            ))}
          </fieldset>
        )}
        <button className="primary" type="submit" disabled={saving}>
          {saving ? "Adding…" : "Add service"}
        </button>
      </form>
    </>
  );
}
