import React, { useState } from "react";
import type { AnalysisReport } from "../engine/types";
import { downloadTextFile } from "../services/bundleExporter";
import { Check, Code2, Copy, Download, FileArchive, Lock, ShieldAlert } from "lucide-react";

type TargetTab = "vitest" | "pytest" | "playwright" | "jsonSchema" | "auditMarkdown";

const TAB_META: Record<
  TargetTab,
  { label: string; filename: string; subtitle: string }
> = {
  vitest: {
    label: "Vitest + Zod",
    filename: "vitest.contract.test.ts",
    subtitle: "TypeScript strict runtime schema regression test",
  },
  pytest: {
    label: "Pytest + Pydantic v2",
    filename: "test_contract_drift.py",
    subtitle: "Python backend strict contract guard",
  },
  playwright: {
    label: "Playwright API",
    filename: "playwright.contract.spec.ts",
    subtitle: "Network route intercept & live endpoint check",
  },
  jsonSchema: {
    label: "JSON Schema 2020-12",
    filename: "baseline.schema.json",
    subtitle: "Inferred Draft 2020-12 contract specification",
  },
  auditMarkdown: {
    label: "Audit Report (.md)",
    filename: "DRIFT_AUDIT_REPORT.md",
    subtitle: "PR comment & incident postmortem summary",
  },
};

interface Props {
  report: AnalysisReport;
  onExportZip: () => void;
  exportingZip: boolean;
}

export const CodegenView: React.FC<Props> = ({
  report,
  onExportZip,
  exportingZip,
}) => {
  const [tab, setTab] = useState<TargetTab>("vitest");
  const [copied, setCopied] = useState(false);

  const activeContent = report.generated[tab];
  const meta = TAB_META[tab];
  const locked = report.exportLocked;

  const handleCopy = async () => {
    if (locked) return;
    try {
      await navigator.clipboard.writeText(activeContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback for non-HTTPS local preview
      const ta = document.createElement("textarea");
      ta.value = activeContent;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <section className="panel" aria-label="Deterministic Test Codegen">
      <div className="panel-header">
        <h2 className="panel-title">
          <Code2 size={16} color="var(--accent-primary)" />
          1-Click Deterministic Regression Suite Generator
        </h2>
        <div className="panel-actions">
          <button
            type="button"
            className="btn btn-sm"
            disabled={locked}
            title={
              locked
                ? "Re-enable Auto-Redaction before copying code while unmasked PII is present"
                : `Copy ${meta.label}`
            }
            onClick={handleCopy}
            data-testid="codegen-copy-btn"
          >
            {locked ? (
              <Lock size={13} />
            ) : copied ? (
              <Check size={13} color="var(--success)" />
            ) : (
              <Copy size={13} />
            )}
            {locked ? "Copy Locked" : copied ? "Copied" : "Copy Code"}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={locked}
            title={locked ? "Re-enable Auto-Redaction before downloading fixtures containing PII" : `Download ${meta.filename}`}
            onClick={() => {
              if (!locked) downloadTextFile(meta.filename, activeContent);
            }}
            data-testid="codegen-download-btn"
          >
            {locked ? <Lock size={13} /> : <Download size={13} />}
            {locked ? "Download Locked" : meta.filename}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={onExportZip}
            disabled={exportingZip || locked}
            data-testid="codegen-export-zip-btn"
          >
            {locked ? <Lock size={13} /> : <FileArchive size={13} />}
            {locked ? "Export Locked" : exportingZip ? "Packing ZIP..." : "Export Full ZIP (11 Files)"}
          </button>
        </div>
      </div>

      <div className="panel-body">
        {locked && (
          <div className="error-banner" role="alert" data-testid="codegen-locked-banner" style={{ marginBottom: 12 }}>
            <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 1 }} />
            <div>
              <strong>PII Scrubbing Paused — Export Locked</strong>
              <div style={{ fontSize: 12, marginTop: 2, fontWeight: 500 }}>
                Code copy, file downloads, and ZIP exports are locked while unmasked PII exists in the active payloads. Re-enable Auto-Redaction in Payload &amp; PII.
              </div>
            </div>
          </div>
        )}
        <div className="filter-bar">
          <div className="segmented" role="tablist" aria-label="Test framework target" style={{ flexWrap: "wrap" }}>
            {(Object.keys(TAB_META) as TargetTab[]).map((key) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                className={`seg-btn ${tab === key ? "active" : ""}`}
                onClick={() => setTab(key)}
              >
                {TAB_META[key].label}
              </button>
            ))}
          </div>
          <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
            {meta.subtitle}
          </span>
        </div>

        <pre className="code-viewer" data-testid="codegen-output">
          {activeContent}
        </pre>
      </div>
    </section>
  );
};
