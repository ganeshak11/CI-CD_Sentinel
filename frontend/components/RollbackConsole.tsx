"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import {
  getDeploymentRCA,
  getRollbackPreview,
  triggerRedeploy,
  triggerRollback,
} from "@/services/api";
import { RiskLevel, RollbackPreview } from "@/types/rca";

const riskColor: Record<RiskLevel, string> = {
  low: "var(--green)",
  medium: "var(--yellow)",
  high: "var(--red)",
};

export default function RollbackConsole({
  deploymentId,
  onTriggered,
}: {
  deploymentId: string;
  onTriggered: () => void;
}) {
  const [preview, setPreview] = useState<RollbackPreview | null>(null);
  const [targetSha, setTargetSha] = useState("Not available");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(null);

  // Runs one action at a time and shows any error it throws
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      setPreview(null);
      setNotice({ text: err instanceof Error ? err.message : "Request failed", ok: false });
    } finally {
      setBusy(false);
    }
  }

  function openPreview() {
    run(async () => {
      const result = await getRollbackPreview(deploymentId);
      // The preview has no commit SHA, so read it from the target's RCA data
      const target = await getDeploymentRCA(result.targetDeployment.id).catch(() => null);
      setTargetSha(target?.commit?.sha.slice(0, 7) ?? "Not available");
      setPreview(result);
    });
  }

  function confirmRollback() {
    run(async () => {
      await triggerRollback(deploymentId);
      setPreview(null);
      setNotice({ text: "Rollback triggered.", ok: true });
      onTriggered();
    });
  }

  function redeploy() {
    if (!window.confirm("Redeploy the same commit?")) return;
    run(async () => {
      await triggerRedeploy(deploymentId);
      setNotice({ text: "Redeploy triggered.", ok: true });
      onTriggered();
    });
  }

  return (
    <div className="border rounded p-4 shadow">
      <h2 className="font-bold text-lg">Rollback Console</h2>

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <button type="button" onClick={openPreview} disabled={busy}>
          Preview Rollback
        </button>
        <button type="button" onClick={redeploy} disabled={busy}>
          Redeploy Same Commit
        </button>
      </div>

      {notice && (
        <p role="status" style={{ color: notice.ok ? "var(--green)" : "var(--red)" }}>
          {notice.text}
        </p>
      )}

      {/* Rendered into <body> so that other cards cannot cover the popup */}
      {preview &&
        createPortal(
          <div
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 100,
              background: "rgba(0, 0, 0, 0.7)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 16,
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Rollback preview"
              style={{ background: "var(--bg-card)", padding: 24, borderRadius: 12, width: 420 }}
            >
              <h2 className="font-bold text-lg">Rollback Preview</h2>
              <p>Target commit: {targetSha}</p>
              <p>Date: {new Date(preview.targetDeployment.startedAt).toLocaleString()}</p>
              <p>Status: {preview.targetDeployment.conclusion}</p>
              <p>
                Affected services:{" "}
                {preview.dependentServices.map((s) => s.name).join(", ") || "None"}
              </p>
              <p style={{ color: riskColor[preview.riskLevel] }}>Risk: {preview.riskLevel} ({preview.reason})</p>

              <div style={{ display: "flex", gap: 12, marginTop: 16 }}>
                <button type="button" onClick={confirmRollback} disabled={busy}>
                  Confirm Rollback
                </button>
                <button type="button" onClick={() => setPreview(null)} disabled={busy}>
                  Cancel
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}