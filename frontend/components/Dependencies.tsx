"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getServiceGraph, setDependencies } from "@/services/api";
import { ServiceGraph } from "@/types/graph";
import { errorText } from "@/utils/format";

/** Shows and edits what a service depends on. */
export default function Dependencies({ serviceId }: { serviceId: string }) {
  const [graph, setGraph] = useState<ServiceGraph | null>(null);
  const [draft, setDraft] = useState<string[] | null>(null); // set while editing
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getServiceGraph().then(setGraph).catch((err) => setError(errorText(err, "Could not load the dependencies")));
  }, [serviceId]);

  const others = graph?.services.filter((s) => s.id !== serviceId) ?? [];
  const current = graph?.dependencies.filter((d) => d.serviceId === serviceId).map((d) => d.dependsOn) ?? [];
  const affected = graph?.services.find((s) => s.id === serviceId)?.affects ?? [];
  const names = (ids: string[]) =>
    others.filter((s) => ids.includes(s.id)).map((s) => s.name).join(", ") || "Nothing";

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await setDependencies(serviceId, draft ?? []);
      setGraph(await getServiceGraph());
      setDraft(null);
    } catch (err) {
      setError(errorText(err, "Could not save the dependencies"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel">
      <header>
        <h2>Dependencies</h2>
        <Link href={`/graph?service=${serviceId}`}>See graph</Link>
      </header>
      <div className="body">
        {error && <p className="notice bad" role="alert">{error}</p>}
        {!graph && !error && <p className="muted">Loading…</p>}
        {graph && !draft && (
          <>
            <dl className="list">
              <dt>Depends on</dt><dd>{names(current)}</dd>
              <dt>Affects</dt><dd>{names(affected)}</dd>
            </dl>
            {others.length > 0 && <button type="button" onClick={() => setDraft(current)}>Edit</button>}
          </>
        )}
        {draft && (
          <>
            <fieldset disabled={saving}>
              <legend>This service depends on</legend>
              {others.map((s) => (
                <label key={s.id} className="check">
                  <input
                    type="checkbox"
                    checked={draft.includes(s.id)}
                    onChange={(e) =>
                      setDraft(e.target.checked ? [...draft, s.id] : draft.filter((id) => id !== s.id))
                    }
                  />
                  {s.name}
                </label>
              ))}
            </fieldset>
            <div className="actions">
              <button type="button" className="primary" onClick={save} disabled={saving}>
                {saving ? "Saving…" : "Save"}
              </button>
              <button type="button" onClick={() => setDraft(null)} disabled={saving}>Cancel</button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
