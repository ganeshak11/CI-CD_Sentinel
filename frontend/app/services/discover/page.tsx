"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { createService, discoverRepositories, getServices, Repository } from "@/services/api";
import { errorText } from "@/utils/format";

interface Choice {
  name: string;
  healthEndpoint: string;
  environment: string;
  error?: string;
}

export default function DiscoverServices() {
  const [repos, setRepos] = useState<Repository[] | null>(null);
  const [names, setNames] = useState<string[]>([]); // of services that exist already
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [search, setSearch] = useState("");
  const [added, setAdded] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([discoverRepositories(), getServices()])
      .then(([found, services]) => {
        setRepos(found);
        setNames(services.map((s) => s.name));
      })
      .catch((err) => setError(errorText(err, "Could not load the repositories")));
  }, []);

  const chosen = Object.keys(choices);
  const visible = repos?.filter(
    (r) => choices[r.fullName] || r.fullName.toLowerCase().includes(search.trim().toLowerCase())
  );

  function toggle(repo: string) {
    setChoices(({ [repo]: current, ...others }) =>
      current
        ? others
        : { ...others, [repo]: { name: repo.split("/")[1], healthEndpoint: "", environment: "production" } }
    );
  }

  const change = (repo: string, part: Partial<Choice>) =>
    setChoices((all) => ({ ...all, [repo]: { ...all[repo], ...part, error: undefined } }));

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    const failed: Record<string, Choice> = {};
    const taken = new Set(names);
    const done: string[] = [];

    for (const [repo, choice] of Object.entries(choices)) {
      const name = choice.name.trim();
      // Saving an existing name would overwrite that service
      if (taken.has(name)) {
        failed[repo] = { ...choice, error: `A service named "${name}" already exists. Choose another name.` };
        continue;
      }
      try {
        await createService({
          name, repoUrl: repo, healthEndpoint: choice.healthEndpoint.trim(), environment: choice.environment,
        });
        taken.add(name);
        done.push(repo);
      } catch (err) {
        failed[repo] = { ...choice, error: errorText(err, "Could not add this service") };
      }
    }

    setNames([...taken]);
    setAdded((n) => n + done.length);
    setRepos((all) => all?.map((r) => (done.includes(r.fullName) ? { ...r, tracked: true } : r)) ?? null);
    setChoices(failed); // what failed stays open, to correct and try again
    setSaving(false);
  }

  return (
    <>
      <div className="head">
        <div>
          <h1>Add services</h1>
          <p>Choose the repositories you deploy from. Each needs a health URL that Sentinel can reach.</p>
        </div>
        <Link className="button" href="/services/new">Enter by hand</Link>
      </div>

      {error && <p className="notice bad" role="alert">{error}</p>}
      {added > 0 && (
        <p className="notice ok" role="status">
          Added {added} service{added === 1 ? "" : "s"}. Next, <Link href="/services/setup-webhook">connect GitHub</Link>.
        </p>
      )}
      {!error && !repos && <p className="muted">Asking GitHub for your repositories…</p>}

      {visible && (
        <form className="panel picker" style={{ maxWidth: "none" }} onSubmit={handleSubmit}>
          <header>
            <div className="filters">
              <input
                type="search"
                aria-label="Search repositories"
                placeholder="Search repositories"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <button className="primary" type="submit" disabled={saving || chosen.length === 0}>
              {saving ? "Adding…" : chosen.length ? `Add ${chosen.length} selected` : "Add selected"}
            </button>
          </header>

          {visible.length === 0 ? (
            <p className="empty">
              {search ? "No repository matches." : "Sentinel's GitHub token cannot see any repositories."}
            </p>
          ) : (
            <ul className="rows">
              {visible.map((repo) => {
                const choice = choices[repo.fullName];
                const id = `repo-${repo.fullName}`;
                return (
                  <li key={repo.fullName}>
                    <div className="spread">
                      <label className="check">
                        <input type="checkbox" checked={!!choice} disabled={saving} onChange={() => toggle(repo.fullName)} />
                        {repo.fullName}
                      </label>
                      <span className="muted small">
                        {[repo.tracked && "Already added", repo.private && "Private"].filter(Boolean).join(", ")}
                      </span>
                    </div>
                    {repo.description && <p className="muted small">{repo.description}</p>}
                    {choice && (
                      <div className="fields">
                        <div className="field">
                          <label htmlFor={`${id}-name`}>Name</label>
                          <input
                            id={`${id}-name`}
                            required
                            value={choice.name}
                            onChange={(e) => change(repo.fullName, { name: e.target.value })}
                          />
                        </div>
                        <div className="field">
                          <label htmlFor={`${id}-health`}>Health URL</label>
                          <input
                            id={`${id}-health`}
                            type="url"
                            required
                            value={choice.healthEndpoint}
                            onChange={(e) => change(repo.fullName, { healthEndpoint: e.target.value })}
                          />
                        </div>
                        <div className="field">
                          <label htmlFor={`${id}-env`}>Environment</label>
                          <select
                            id={`${id}-env`}
                            value={choice.environment}
                            onChange={(e) => change(repo.fullName, { environment: e.target.value })}
                          >
                            <option value="production">Production</option>
                            <option value="staging">Staging</option>
                            <option value="development">Development</option>
                          </select>
                        </div>
                      </div>
                    )}
                    {choice?.error && (
                      <p className="small" role="alert" style={{ color: "var(--bad)", marginTop: 8 }}>{choice.error}</p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </form>
      )}
    </>
  );
}
