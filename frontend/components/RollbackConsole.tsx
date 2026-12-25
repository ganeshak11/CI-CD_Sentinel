"use client";

import { ReactNode, useEffect, useRef, useState } from "react";
import { RiskLevelMark } from "@/components/Status";
import { getDeploymentRCA, getRollbackPreview, triggerRedeploy, triggerRollback } from "@/services/api";
import { RollbackPreview } from "@/types/rca";
import { dateTime, errorText, shortSha } from "@/utils/format";

/** A native dialog: it traps focus and closes on Escape by itself. */
function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} aria-label={title} onClose={onClose}>
      <h2>{title}</h2>
      {children}
    </dialog>
  );
}

export default function RollbackConsole({
  deploymentId,
  onTriggered,
}: {
  deploymentId: string;
  onTriggered: () => void;
}) {
  const [open, setOpen] = useState<"rollback" | "redeploy" | null>(null);
  const [preview, setPreview] = useState<RollbackPreview | null>(null);
  const [target, setTarget] = useState<{ sha: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(null);

  // Runs one action at a time and shows any error it throws
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      setOpen(null);
      setNotice({ text: errorText(err, "The request failed"), ok: false });
    } finally {
      setBusy(false);
    }
  }

  const openPreview = () =>
    run(async () => {
      const result = await getRollbackPreview(deploymentId);
      // The preview has no commit, so read it from the target's RCA data
      const rca = await getDeploymentRCA(result.targetDeployment.id).catch(() => null);
      setTarget(rca?.commit ?? null);
      setPreview(result);
      setOpen("rollback");
    });

  const confirm = (action: (id: string) => Promise<unknown>, done: string) =>
    run(async () => {
      await action(deploymentId);
      setOpen(null);
      setNotice({ text: done, ok: true });
      onTriggered();
    });

  return (
    <section className="panel">
      <header><h2>Recover</h2></header>
      <div className="body">
        <div className="actions">
          <button type="button" className="primary" onClick={openPreview} disabled={busy}>Roll back…</button>
          <button type="button" onClick={() => setOpen("redeploy")} disabled={busy}>Redeploy…</button>
        </div>
        {notice && <p role="status" className={`notice ${notice.ok ? "ok" : "bad"}`}>{notice.text}</p>}
      </div>

      {open === "rollback" && preview && (
        <Dialog title="Roll back to the last working deployment?" onClose={() => setOpen(null)}>
          <dl className="list">
            <dt>Restores</dt>
            <dd>{target ? <><code>{shortSha(target.sha)}</code> {target.message.split("\n")[0]}</> : "Commit not available"}</dd>
            <dt>Deployed</dt><dd>{dateTime(preview.targetDeployment.startedAt)}</dd>
            <dt>Also affects</dt>
            <dd>{preview.dependentServices.map((s) => s.name).join(", ") || "No other services"}</dd>
            <dt>Risk</dt>
            <dd><RiskLevelMark level={preview.riskLevel} /> <span className="muted small">{preview.reason}</span></dd>
          </dl>
          <div className="actions">
            <button
              type="button"
              className="danger"
              disabled={busy}
              onClick={() => confirm(triggerRollback, "Rollback started on GitHub.")}
            >
              Roll back
            </button>
            <button type="button" onClick={() => setOpen(null)} disabled={busy}>Cancel</button>
          </div>
        </Dialog>
      )}

      {open === "redeploy" && (
        <Dialog title="Redeploy the same commit?" onClose={() => setOpen(null)}>
          <p>GitHub will run this workflow again with the same code.</p>
          <div className="actions">
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => confirm(triggerRedeploy, "Redeploy started on GitHub.")}
            >
              Redeploy
            </button>
            <button type="button" onClick={() => setOpen(null)} disabled={busy}>Cancel</button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
