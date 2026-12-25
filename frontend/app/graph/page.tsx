"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import FlowGraph, { FlowLink, FlowNode } from "@/components/FlowGraph";
import { Health, RunStatus } from "@/components/Status";
import { getDeploymentChain, getFailureChain, getServiceGraph } from "@/services/api";
import { DeploymentChain, FailureChain, ServiceGraph } from "@/types/graph";
import { errorName, errorText, shortSha, timeAgo } from "@/utils/format";
import { layers } from "@/utils/layers";

const REFRESH_MS = 30000;
const MAX_FILES = 6;

type Commit = { sha: string; message: string } | null | undefined;
const headline = (commit: Commit, fallback: string) => commit?.message.split("\n")[0] || fallback;

/** Load now and every 30 seconds. Data of an earlier key is never shown for a new one. */
function usePolled<T>(key: string | null, load: (key: string) => Promise<T>) {
  const [state, setState] = useState<{ key: string; data?: T; error?: string } | null>(null);

  useEffect(() => {
    if (key === null) return;
    let current = true;
    const run = () =>
      load(key)
        .then((data) => current && setState({ key, data }))
        .catch((err) => {
          if (!current) return;
          const error = errorText(err, "Could not load the graph");
          // After a failed refresh, keep showing what was loaded before
          setState((old) => ({ key, data: old?.key === key ? old.data : undefined, error }));
        });
    run();
    const interval = setInterval(run, REFRESH_MS);
    return () => {
      current = false;
      clearInterval(interval);
    };
  }, [key, load]);

  return state?.key === key ? state : null;
}

function Problem({ text }: { text?: string }) {
  return text ? <p className="notice bad" role="alert">{text}</p> : null;
}

function Services({ graph, selected, onSelect }: {
  graph: ServiceGraph;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const byId = new Map(graph.services.map((s) => [s.id, s]));
  const chosen = selected ? byId.get(selected) : undefined;
  const lit = chosen && new Set([chosen.id, ...chosen.affects]);
  const names = chosen?.affects.map((id) => byId.get(id)?.name).filter(Boolean) ?? [];

  const columns = layers(graph.services.map((s) => s.id), graph.dependencies).map((ids) =>
    ids.map((id): FlowNode => {
      const service = byId.get(id)!;
      return {
        id,
        title: service.name,
        detail: <Health status={service.health ?? undefined} />,
        faded: lit && !lit.has(id),
        selected: id === selected,
        onSelect: () => onSelect(id),
      };
    })
  );
  // From the service that would fail to the one that would feel it
  const links = graph.dependencies.map(({ serviceId, dependsOn }): FlowLink => ({
    from: dependsOn,
    to: serviceId,
    kind: lit?.has(dependsOn) && lit.has(serviceId) ? "alert" : undefined,
  }));

  return (
    <>
      <FlowGraph label="Services and their dependencies" columns={columns} links={links} />
      <p className="body muted" aria-live="polite">
        {chosen
          ? names.length
            ? `If ${chosen.name} fails, ${names.length === 1 ? "1 service is" : `${names.length} services are`} affected: ${names.join(", ")}.`
            : `If ${chosen.name} fails, no other service is affected.`
          : graph.dependencies.length
            ? "Arrows point from a service to those that depend on it. Select one to see what its failure would affect."
            : "No dependencies yet. Set them on the page of a service."}
      </p>
    </>
  );
}

function Chain({ chain, selected, onSelect }: {
  chain: DeploymentChain;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const title = new Map(chain.deployments.map((d) => [d.id, headline(d.commit, d.workflowName)]));
  const done = chain.rollbacks.filter((r) => r.status === "triggered");
  // Repeated rollbacks between the same two deployments are one arrow
  const pairs = [...new Map(done.map((r) => [`${r.deploymentId}>${r.targetDeploymentId}`, r])).values()];

  return (
    <>
      <FlowGraph
        key={chain.service.id}
        startAtEnd
        label={`Deployments of ${chain.service.name}, oldest first`}
        columns={chain.deployments.map((d) => [
          {
            id: d.id,
            title: title.get(d.id)!,
            detail: <><RunStatus run={d} /> <span className="muted">{timeAgo(d.startedAt)}</span></>,
            selected: d.id === selected,
            onSelect: () => onSelect(d.id),
          },
        ])}
        links={[
          ...chain.deployments.slice(1).map((d, i): FlowLink => ({ from: chain.deployments[i].id, to: d.id })),
          ...pairs.map((r): FlowLink => ({ from: r.deploymentId, to: r.targetDeploymentId, kind: "rollback" })),
        ]}
      />
      <div className="body muted">
        <p>Oldest first. Select a deployment to see what led to its result.</p>
        {pairs.filter((r) => title.has(r.deploymentId)).map((r) => (
          <p key={r.id}>
            “{title.get(r.deploymentId)}” was rolled back to “{title.get(r.targetDeploymentId) ?? "an older deployment"}”{" "}
            {timeAgo(r.triggeredAt)}.
          </p>
        ))}
      </div>
    </>
  );
}

function Failure({ chain }: { chain: FailureChain }) {
  const { deployment, commit, errorPatterns, rollbacks, affectedServices } = chain;
  const related = new Set(errorPatterns.flatMap((e) => e.relatedFiles ?? []));
  const files = [...chain.changedFiles].sort((a, b) => Number(related.has(b.path)) - Number(related.has(a.path)));
  const hidden = files.length - MAX_FILES;
  const targets = [...new Map(rollbacks.map((r) => [r.targetDeploymentId, r])).values()];

  const columns: FlowNode[][] = [
    [
      ...files.slice(0, MAX_FILES).map((f) => ({
        id: `file:${f.path}`,
        title: f.path.split("/").slice(-2).join("/"),
        detail: related.has(f.path) ? "Mentioned in an error" : f.changeType,
        faded: related.size > 0 && !related.has(f.path),
      })),
      ...(hidden > 0 ? [{ id: "files", title: `${hidden} more files`, faded: true }] : []),
    ],
    errorPatterns.map((e) => ({ id: e.id, title: errorName(e.type), detail: `Found ${e.count ?? 1}x, ${e.severity}` })),
    [{ id: deployment.id, title: headline(commit, deployment.workflowName), detail: <RunStatus run={deployment} /> }],
    targets.map((r) => ({
      id: r.id,
      title: headline(r.target?.commit, "Earlier deployment"),
      detail: r.status === "failed" ? "Rollback failed" : "Rolled back to this",
    })),
  ].filter((column) => column.length > 0);

  const links: FlowLink[] = [
    ...errorPatterns.flatMap((e) =>
      (e.relatedFiles ?? []).map((path): FlowLink => ({ from: `file:${path}`, to: e.id, kind: "alert" }))
    ),
    ...errorPatterns.map((e): FlowLink => ({ from: e.id, to: deployment.id, kind: "alert" })),
    ...targets.map((r): FlowLink => ({ from: deployment.id, to: r.id, kind: "rollback" })),
  ];

  return (
    <>
      <FlowGraph label="Changed files, errors, deployment and rollbacks" columns={columns} links={links} />
      <div className="body muted">
        <p>
          Commit <code>{shortSha(commit?.sha)}</code>: {chain.changedFiles.length} changed files,{" "}
          {errorPatterns.length} kinds of error
          {related.size > 0 && <>. Look first at <code>{[...related].join(", ")}</code></>}.
        </p>
        {affectedServices.length > 0 && (
          <p>Services that depend on this one: {affectedServices.map((s) => s.name).join(", ")}.</p>
        )}
      </div>
    </>
  );
}

function GraphPage() {
  const router = useRouter();
  const params = useSearchParams();
  const service = params.get("service");
  const deployment = params.get("deployment");

  const graph = usePolled("services", getServiceGraph);
  const chain = usePolled(service, getDeploymentChain);
  const failure = usePolled(deployment, getFailureChain);

  // The selection lives in the address, so a view can be shared
  const select = (serviceId: string, deploymentId?: string) => {
    const query = new URLSearchParams({ service: serviceId, ...(deploymentId ? { deployment: deploymentId } : {}) });
    router.replace(`/graph?${query}`, { scroll: false });
  };

  return (
    <>
      <div className="head">
        <div>
          <h1>Graph</h1>
          <p>How services depend on each other, and what led to each deployment&apos;s result.</p>
        </div>
      </div>

      <section className="panel">
        <header>
          <h2>Services</h2>
          {service && <Link href={`/services/${service}`}>Open this service</Link>}
        </header>
        <Problem text={graph?.error} />
        {!graph && <p className="empty">Loading the graph…</p>}
        {graph?.data &&
          (graph.data.services.length ? (
            <Services graph={graph.data} selected={service} onSelect={(id) => select(id)} />
          ) : (
            <p className="empty">No services yet. <Link href="/services/discover">Add some</Link> to see how they connect.</p>
          ))}
      </section>

      {service && (
        <section className="panel">
          <header><h2>Deployments{chain?.data && ` of ${chain.data.service.name}`}</h2></header>
          <Problem text={chain?.error} />
          {!chain && <p className="empty">Loading deployments…</p>}
          {chain?.data &&
            (chain.data.deployments.length ? (
              <Chain chain={chain.data} selected={deployment} onSelect={(id) => select(service, id)} />
            ) : (
              <p className="empty">This service has not been deployed yet.</p>
            ))}
        </section>
      )}

      {deployment && (
        <section className="panel">
          <header>
            <h2>From change to result</h2>
            <Link href={`/deployments/${deployment}`}>Open this deployment</Link>
          </header>
          <Problem text={failure?.error} />
          {!failure && <p className="empty">Loading…</p>}
          {failure?.data && <Failure chain={failure.data} />}
        </section>
      )}
    </>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<p className="muted">Loading the graph…</p>}>
      <GraphPage />
    </Suspense>
  );
}
