import React, { useMemo, useState } from "react";
import type { AnalysisReport, DriftSeverity } from "../engine/types";
import { GitCompareArrows, Search, ShieldAlert, Wrench } from "lucide-react";

interface Props {
  report: AnalysisReport;
  onJumpToReplay: () => void;
  onJumpToCodegen: () => void;
}

export const DiffView: React.FC<Props> = ({
  report,
  onJumpToReplay,
  onJumpToCodegen,
}) => {
  const [filter, setFilter] = useState<"ALL" | DriftSeverity>("ALL");
  const [query, setQuery] = useState("");
  const [showSchema, setShowSchema] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return report.changes.filter((c) => {
      if (filter !== "ALL" && c.severity !== filter) return false;
      if (!q) return true;
      return (
        c.path.toLowerCase().includes(q) ||
        c.summary.toLowerCase().includes(q) ||
        c.kind.toLowerCase().includes(q)
      );
    });
  }, [report.changes, filter, query]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">
            <GitCompareArrows size={16} color="var(--accent-primary)" />
            AST Contract Diff &amp; Breaking-Change Audit
          </h2>
          <div className="panel-actions">
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setShowSchema((s) => !s)}
            >
              {showSchema ? "Hide Inferred Schemas" : "View Draft 2020-12 Schemas"}
            </button>
            <button type="button" className="btn btn-sm" onClick={onJumpToCodegen}>
              View Generated Tests
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={onJumpToReplay}>
              <Wrench size={13} />
              Open Replay Sandbox
            </button>
          </div>
        </div>

        <div className="panel-body">
          <div className="filter-bar">
            <div className="segmented" role="tablist" aria-label="Severity filter">
              <button
                type="button"
                className={`seg-btn ${filter === "ALL" ? "active" : ""}`}
                onClick={() => setFilter("ALL")}
              >
                All ({report.changes.length})
              </button>
              <button
                type="button"
                className={`seg-btn ${filter === "BREAKING" ? "active" : ""}`}
                onClick={() => setFilter("BREAKING")}
              >
                Breaking ({report.breakingCount})
              </button>
              <button
                type="button"
                className={`seg-btn ${filter === "WARNING" ? "active" : ""}`}
                onClick={() => setFilter("WARNING")}
              >
                Warning ({report.warningCount})
              </button>
              <button
                type="button"
                className={`seg-btn ${filter === "SAFE" ? "active" : ""}`}
                onClick={() => setFilter("SAFE")}
              >
                Safe ({report.safeAdditiveCount})
              </button>
            </div>

            <div style={{ position: "relative", minWidth: 220, flex: "0 1 280px" }}>
              <Search
                size={14}
                style={{
                  position: "absolute",
                  left: 10,
                  top: "50%",
                  transform: "translateY(-50%)",
                  color: "var(--text-muted)",
                }}
              />
              <input
                aria-label="Filter drift by JSONPath"
                className="input mono"
                style={{ paddingLeft: 30, fontSize: 12 }}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search JSONPath (e.g. $.customer)"
              />
            </div>
          </div>

          {filtered.length === 0 ? (
            <div
              style={{
                padding: 20,
                borderRadius: 10,
                background: "var(--bg-inset)",
                textAlign: "center",
                color: "var(--text-secondary)",
              }}
            >
              No contract drifts match the active filter.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {filtered.map((ch) => (
                <article key={ch.id} className={`diff-card ${ch.severity}`}>
                  <div className="diff-head">
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span
                        className={`badge ${
                          ch.severity === "BREAKING"
                            ? "badge-danger"
                            : ch.severity === "WARNING"
                            ? "badge-warning"
                            : "badge-success"
                        }`}
                      >
                        {ch.severity}
                      </span>
                      <code className="mono" style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)" }}>
                        {ch.path}
                      </code>
                      <span className="badge badge-neutral mono">{ch.kind}</span>
                    </div>
                    {ch.suggestedRule && (
                      <span className="badge badge-cyan mono">
                        Auto-Fix: {ch.suggestedRule.op}
                      </span>
                    )}
                  </div>

                  <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>
                    {ch.summary}
                  </div>
                  <div style={{ fontSize: 12.2, color: "var(--text-secondary)" }}>
                    {ch.impact}
                  </div>

                  <div className="diff-compare">
                    <div className="diff-pill-box">
                      <div style={{ fontSize: 10.5, color: "var(--text-muted)", marginBottom: 3 }}>
                        BASELINE CONTRACT
                      </div>
                      <div style={{ color: "var(--success)" }}>{ch.baselineType}</div>
                      {ch.baselineSample && (
                        <div style={{ color: "var(--text-secondary)", marginTop: 2 }}>
                          sample: {ch.baselineSample}
                        </div>
                      )}
                    </div>
                    <div className="diff-pill-box">
                      <div style={{ fontSize: 10.5, color: "var(--text-muted)", marginBottom: 3 }}>
                        OBSERVED PAYLOAD
                      </div>
                      <div style={{ color: ch.severity === "BREAKING" ? "var(--danger)" : "var(--warning)" }}>
                        {ch.observedType}
                      </div>
                      {ch.observedSample && (
                        <div style={{ color: "var(--text-secondary)", marginTop: 2 }}>
                          sample: {ch.observedSample}
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}

          {showSchema && (
            <div className="dual-grid" style={{ marginTop: 16 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6, color: "var(--success)" }}>
                  Inferred Baseline JSON Schema (Draft 2020-12)
                </div>
                <pre className="code-viewer" style={{ maxHeight: 320 }}>
                  {JSON.stringify(report.baselineSchema, null, 2)}
                </pre>
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6, color: "var(--danger)" }}>
                  Inferred Observed JSON Schema (Draft 2020-12)
                </div>
                <pre className="code-viewer" style={{ maxHeight: 320 }}>
                  {JSON.stringify(report.observedSchema, null, 2)}
                </pre>
              </div>
            </div>
          )}

          {report.breakingCount > 0 && (
            <div
              style={{
                marginTop: 14,
                padding: "10px 14px",
                borderRadius: 9,
                background: "var(--danger-soft)",
                border: "1px solid rgba(244, 63, 94, 0.3)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 8,
                fontSize: 12.5,
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 7, color: "var(--danger)", fontWeight: 700 }}>
                <ShieldAlert size={15} />
                CI Release Gate verdict is BLOCK_CI ({report.breakingCount} breaking changes).
              </span>
              <span style={{ color: "var(--text-secondary)" }}>
                {report.suggestedRules.length} deterministic adapter rules synthesized for instant local replay.
              </span>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
