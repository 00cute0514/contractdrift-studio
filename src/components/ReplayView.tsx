import React from "react";
import type { AnalysisReport, ReplayRule } from "../engine/types";
import { downloadTextFile } from "../services/bundleExporter";
import {
  CheckCircle2,
  Download,
  Lock,
  PlayCircle,
  RotateCcw,
  Terminal,
  XCircle,
} from "lucide-react";

interface Props {
  report: AnalysisReport;
  rules: ReplayRule[];
  onToggleRule: (ruleId: string) => void;
  onEnableAll: () => void;
  onDisableAll: () => void;
  onResetRules: () => void;
}

export const ReplayView: React.FC<Props> = ({
  report,
  rules,
  onToggleRule,
  onEnableAll,
  onDisableAll,
  onResetRules,
}) => {
  const { replay } = report;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <section className="panel" aria-label="Local Replay Sandbox">
        <div className="panel-header">
          <h2 className="panel-title">
            <PlayCircle size={16} color="var(--accent-primary)" />
            Local Adapter Replay Sandbox (Live Schema Verification)
          </h2>
          <div className="panel-actions">
            <button type="button" className="btn btn-sm btn-ghost" onClick={onEnableAll}>
              Enable All Fixes
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={onDisableAll}>
              Disable All
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={onResetRules}>
              <RotateCcw size={12} />
              Reset
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={report.exportLocked}
              title={
                report.exportLocked
                  ? "Re-enable Auto-Redaction before exporting replay-sandbox.mjs"
                  : "Download standalone replay-sandbox.mjs"
              }
              onClick={() => {
                if (!report.exportLocked) {
                  downloadTextFile("replay-sandbox.mjs", report.generated.replayScript);
                }
              }}
            >
              {report.exportLocked ? <Lock size={13} /> : <Download size={13} />}
              {report.exportLocked ? "Export Locked" : "replay-sandbox.mjs"}
            </button>
          </div>
        </div>

        <div className="panel-body">
          <div className="dual-grid" style={{ marginBottom: 16 }}>
            <div
              className="diff-card"
              style={{
                borderColor: replay.passedBefore ? "rgba(16, 185, 129, 0.45)" : "rgba(244, 63, 94, 0.45)",
              }}
            >
              <div className="diff-head">
                <span style={{ fontWeight: 700, fontSize: 13 }}>Pre-Patch Observed Payload</span>
                <span className={`badge ${replay.passedBefore ? "badge-success" : "badge-danger"}`}>
                  {replay.passedBefore ? (
                    <>
                      <CheckCircle2 size={12} /> PASS (0 errors)
                    </>
                  ) : (
                    <>
                      <XCircle size={12} /> FAIL ({replay.beforeErrors.length} violations)
                    </>
                  )}
                </span>
              </div>
              {replay.beforeErrors.length > 0 ? (
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: "var(--text-secondary)" }}>
                  {replay.beforeErrors.slice(0, 8).map((err, i) => (
                    <li key={`${err.path}-${i}`} style={{ marginBottom: 4 }}>
                      <code className="mono" style={{ color: "var(--danger)" }}>
                        {err.path}
                      </code>{" "}
                      — {err.message}
                    </li>
                  ))}
                </ul>
              ) : (
                <div style={{ fontSize: 12.5, color: "var(--success)" }}>
                  Observed payload already conforms to the baseline contract.
                </div>
              )}
            </div>

            <div
              className="diff-card"
              style={{
                borderColor: replay.passedAfter ? "rgba(16, 185, 129, 0.55)" : "rgba(244, 63, 94, 0.45)",
              }}
            >
              <div className="diff-head">
                <span style={{ fontWeight: 700, fontSize: 13 }}>Post-Adapter Patched Replay</span>
                <span
                  data-testid="replay-post-verdict"
                  className={`badge ${replay.passedAfter ? "badge-success" : "badge-danger"}`}
                >
                  {replay.passedAfter ? (
                    <>
                      <CheckCircle2 size={12} /> PASS (Contract Restored)
                    </>
                  ) : (
                    <>
                      <XCircle size={12} /> FAIL ({replay.afterErrors.length} remaining)
                    </>
                  )}
                </span>
              </div>
              {replay.afterErrors.length > 0 ? (
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: "var(--text-secondary)" }}>
                  {replay.afterErrors.slice(0, 8).map((err, i) => (
                    <li key={`${err.path}-${i}`} style={{ marginBottom: 4 }}>
                      <code className="mono" style={{ color: "var(--danger)" }}>
                        {err.path}
                      </code>{" "}
                      — {err.message}
                    </li>
                  ))}
                </ul>
              ) : (
                <div style={{ fontSize: 12.5, color: "var(--success)" }}>
                  All {replay.appliedRuleIds.length} adapter rules validated deterministically in{" "}
                  <strong className="mono">{replay.durationMs.toFixed(2)} ms</strong>. Ready for CI export.
                </div>
              )}
            </div>
          </div>

          <div className="dual-grid">
            <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700 }}>
                Synthesized Adapter Rules ({rules.filter((r) => r.enabled).length}/{rules.length} active)
              </div>
              {rules.length === 0 ? (
                <div style={{ padding: 14, borderRadius: 9, background: "var(--bg-inset)", color: "var(--text-secondary)", fontSize: 12.5 }}>
                  No breaking contract drifts require adapter patches.
                </div>
              ) : (
                rules.map((rule) => (
                  <label key={rule.id} className="replay-rule-row" style={{ cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={() => onToggleRule(rule.id)}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <span className="badge badge-cyan mono">{rule.op}</span>
                        <code className="mono" style={{ fontSize: 12, fontWeight: 700 }}>
                          {rule.targetPath}
                        </code>
                        {rule.sourcePath && (
                          <span className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                            &lt;- {rule.sourcePath}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 4 }}>
                        {rule.rationale}
                      </div>
                    </div>
                  </label>
                ))
              )}
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
                <Terminal size={14} color="var(--accent-primary)" />
                Deterministic Replay Trace &amp; Patched JSON
              </div>
              <pre className="log-console" style={{ margin: 0, maxHeight: 165 }}>
                {replay.logs.join("\n")}
              </pre>
              <pre className="code-viewer" style={{ maxHeight: 280 }}>
                {JSON.stringify(replay.patchedPayload, null, 2)}
              </pre>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
