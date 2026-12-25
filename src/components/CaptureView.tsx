import React, { useRef } from "react";
import type { AnalysisError, AnalysisReport, HttpMethod, MaskMode } from "../engine/types";
import {
  ArrowLeftRight,
  Eye,
  FileJson2,
  Play,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
} from "lucide-react";

interface Props {
  title: string;
  endpointSignature: string;
  httpMethod: HttpMethod;
  baselineText: string;
  observedText: string;
  enablePiiMasking: boolean;
  maskMode: MaskMode;
  report: AnalysisReport | null;
  error: AnalysisError | null;
  incidentNote: string;
  onTitleChange: (v: string) => void;
  onEndpointChange: (v: string) => void;
  onMethodChange: (v: HttpMethod) => void;
  onBaselineChange: (v: string) => void;
  onObservedChange: (v: string) => void;
  onToggleMasking: (v: boolean) => void;
  onMaskModeChange: (v: MaskMode) => void;
  onFormatBoth: () => void;
  onSwapPayloads: () => void;
  onRunNow: () => void;
  onJumpToDiff: () => void;
}

export const CaptureView: React.FC<Props> = ({
  title,
  endpointSignature,
  httpMethod,
  baselineText,
  observedText,
  enablePiiMasking,
  maskMode,
  report,
  error,
  incidentNote,
  onTitleChange,
  onEndpointChange,
  onMethodChange,
  onBaselineChange,
  onObservedChange,
  onToggleMasking,
  onMaskModeChange,
  onFormatBoth,
  onSwapPayloads,
  onRunNow,
  onJumpToDiff,
}) => {
  const baseFileRef = useRef<HTMLInputElement>(null);
  const obsFileRef = useRef<HTMLInputElement>(null);

  const handleFileLoad = (
    file: File | undefined,
    setter: (content: string) => void
  ) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") setter(reader.result);
    };
    reader.readAsText(file);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">
            <FileJson2 size={16} color="var(--accent-primary)" />
            Payload Capture Workbench
          </h2>
          <div className="panel-actions">
            <button type="button" className="btn btn-sm btn-ghost" onClick={onFormatBoth}>
              <Sparkles size={13} />
              Format JSON
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={onSwapPayloads}>
              <ArrowLeftRight size={13} />
              Swap
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={onRunNow}>
              <Play size={13} />
              Analyze Drift
            </button>
          </div>
        </div>

        <div className="panel-body">
          {incidentNote && (
            <div
              style={{
                marginBottom: 12,
                padding: "10px 12px",
                borderRadius: 9,
                background: "var(--accent-soft)",
                border: "1px solid rgba(255, 153, 0, 0.28)",
                fontSize: 12.5,
                color: "var(--text-primary)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 8,
              }}
            >
              <span>
                <strong>Captured Incident Context:</strong> {incidentNote}
              </span>
              {report && (
                <button type="button" className="btn btn-sm" onClick={onJumpToDiff}>
                  Inspect {report.breakingCount} Breaking Drifts
                </button>
              )}
            </div>
          )}

          <div className="meta-strip">
            <select
              aria-label="HTTP Method"
              className="select mono"
              value={httpMethod}
              onChange={(e) => onMethodChange(e.target.value as HttpMethod)}
            >
              <option value="WEBHOOK">WEBHOOK</option>
              <option value="POST">POST</option>
              <option value="GET">GET</option>
              <option value="PUT">PUT</option>
              <option value="PATCH">PATCH</option>
            </select>
            <input
              aria-label="Endpoint signature"
              className="input mono"
              value={endpointSignature}
              onChange={(e) => onEndpointChange(e.target.value)}
              placeholder="/api/v2/webhooks/payments"
            />
            <input
              aria-label="Incident title"
              className="input"
              value={title}
              onChange={(e) => onTitleChange(e.target.value)}
              placeholder="Contract incident title"
            />
          </div>

          {error && (
            <div className="error-banner" role="alert" style={{ marginBottom: 12 }}>
              <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 1 }} />
              <div>
                <strong>
                  {error.side === "baseline"
                    ? "Baseline JSON Syntax Error"
                    : error.side === "observed"
                    ? "Observed JSON Syntax Error"
                    : "Engine Error"}
                  {error.line ? ` (Line ${error.line}, Col ${error.column ?? 1})` : ""}
                </strong>
                <div className="mono" style={{ fontSize: 12, marginTop: 2 }}>
                  {error.message}
                </div>
              </div>
            </div>
          )}

          <div className="dual-grid">
            <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--text-primary)" }}>
                  Baseline Contract Payload (Expected v1)
                </span>
                <div>
                  <input
                    ref={baseFileRef}
                    type="file"
                    accept=".json,application/json"
                    style={{ display: "none" }}
                    onChange={(e) => handleFileLoad(e.target.files?.[0], onBaselineChange)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => baseFileRef.current?.click()}
                  >
                    <Upload size={12} />
                    Load JSON
                  </button>
                </div>
              </div>
              <textarea
                aria-label="Baseline JSON payload"
                className="json-textarea"
                spellCheck={false}
                value={baselineText}
                onChange={(e) => onBaselineChange(e.target.value)}
              />
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--text-primary)" }}>
                  Observed Production Payload (Drifted v2)
                </span>
                <div>
                  <input
                    ref={obsFileRef}
                    type="file"
                    accept=".json,application/json"
                    style={{ display: "none" }}
                    onChange={(e) => handleFileLoad(e.target.files?.[0], onObservedChange)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => obsFileRef.current?.click()}
                  >
                    <Upload size={12} />
                    Load JSON
                  </button>
                </div>
              </div>
              <textarea
                aria-label="Observed JSON payload"
                className="json-textarea"
                spellCheck={false}
                value={observedText}
                onChange={(e) => onObservedChange(e.target.value)}
              />
            </div>
          </div>
        </div>
      </section>

      <section className="panel" aria-label="Zero-Knowledge PII Scrubber">
        <div className="panel-header">
          <h2 className="panel-title">
            <ShieldCheck size={16} color="var(--cyan)" />
            Zero-Knowledge PII Shield (Client-Side WebWorker Only)
          </h2>
          <div className="panel-actions">
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={enablePiiMasking}
                onChange={(e) => onToggleMasking(e.target.checked)}
                style={{ accentColor: "var(--cyan)", width: 15, height: 15 }}
              />
              Auto-Redaction Active
            </label>
            <div className="segmented" role="group" aria-label="PII Masking Strategy">
              <button
                type="button"
                className={`seg-btn ${maskMode === "format-preserving" ? "active" : ""}`}
                onClick={() => onMaskModeChange("format-preserving")}
              >
                Format-Preserving
              </button>
              <button
                type="button"
                className={`seg-btn ${maskMode === "deterministic-hash" ? "active" : ""}`}
                onClick={() => onMaskModeChange("deterministic-hash")}
              >
                Deterministic Hash
              </button>
            </div>
          </div>
        </div>

        <div className="panel-body">
          {report?.exportLocked && (
            <div className="error-banner" role="alert" data-testid="pii-paused-banner" style={{ marginBottom: 12 }}>
              <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 1 }} />
              <div>
                <strong>PII Scrubbing Paused — Export Locked</strong>
                <div style={{ fontSize: 12, marginTop: 2, fontWeight: 500 }}>
                  {report.piiUnmaskedCount} sensitive field(s) remain unmasked in local RAM. Vault persistence, shareable URLs, ZIP bundles, and cloud sync are blocked until Auto-Redaction is re-enabled.
                </div>
              </div>
            </div>
          )}

          <p style={{ margin: "0 0 12px", fontSize: 12.5, color: "var(--text-secondary)" }}>
            Sensitive tokens (Luhn-validated payment PANs, JWT/API secrets, emails, phone numbers, tax IDs, IPv4) are scrubbed locally before schema inference, test generation, or AWS Amplify Data vault persistence.
          </p>

          {report && report.piiDetections.length > 0 ? (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Payload &amp; Path</th>
                    <th>Category</th>
                    <th>Risk</th>
                    <th>Masked Replacement</th>
                    <th>Detection Rule</th>
                  </tr>
                </thead>
                <tbody>
                  {report.piiDetections.map((hit) => (
                    <tr key={hit.id}>
                      <td className="mono" style={{ fontSize: 11.8 }}>
                        <span className="badge badge-neutral" style={{ marginRight: 6 }}>
                          {hit.source}
                        </span>
                        {hit.path}
                      </td>
                      <td className="mono" style={{ fontSize: 11.8 }}>
                        {hit.category}
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            hit.risk === "CRITICAL"
                              ? "badge-danger"
                              : hit.risk === "HIGH"
                              ? "badge-warning"
                              : "badge-cyan"
                          }`}
                        >
                          {hit.risk}
                        </span>
                      </td>
                      <td
                        className="mono"
                        style={{
                          fontSize: 11.8,
                          color: hit.redacted ? "var(--cyan)" : "var(--danger)",
                          fontWeight: hit.redacted ? 500 : 700,
                        }}
                      >
                        {hit.maskedValue}
                      </td>
                      <td style={{ color: "var(--text-secondary)", fontSize: 12 }}>{hit.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div
              style={{
                padding: "16px",
                borderRadius: 9,
                background: "var(--bg-inset)",
                color: "var(--text-secondary)",
                display: "flex",
                alignItems: "center",
                gap: 8,
                fontSize: 12.5,
              }}
            >
              <Eye size={15} />
              No sensitive PII fields detected in current payloads.
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
