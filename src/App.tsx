import React, { useCallback, useEffect, useState } from "react";
import { SCENARIO_PRESETS } from "./engine/presets";
import { driftWorkerClient } from "./engine/workerClient";
import { runAnalysisSync } from "./engine/analyze";
import type {
  AnalysisError,
  AnalysisReport,
  HttpMethod,
  MaskMode,
  ReplayRule,
  VaultSnapshot,
} from "./engine/types";
import {
  detectAmplifyRuntime,
  type AmplifyRuntimeStatus,
} from "./services/amplifyBridge";
import {
  decodeShareableHash,
  deleteVaultSnapshot,
  encodeShareableHash,
  listVaultSnapshots,
  saveVaultSnapshot,
} from "./services/vaultAdapter";
import { exportRegressionBundleZip } from "./services/bundleExporter";
import { BrandMark } from "./components/BrandMark";
import { StateMachineFlow } from "./components/StateMachineFlow";
import { CaptureView } from "./components/CaptureView";
import { DiffView } from "./components/DiffView";
import { CodegenView } from "./components/CodegenView";
import { ReplayView } from "./components/ReplayView";
import { VaultView } from "./components/VaultView";
import { ShortcutsModal } from "./components/ShortcutsModal";
import {
  CheckCircle2,
  Code2,
  Database,
  FileArchive,
  FileJson2,
  GitCompareArrows,
  Keyboard,
  Lock,
  Moon,
  PlayCircle,
  ShieldAlert,
  ShieldCheck,
  Sun,
} from "lucide-react";

type WorkspaceTab = "capture" | "diff" | "codegen" | "replay" | "vault";

const DEFAULT_PRESET = SCENARIO_PRESETS[0];

function buildInitialReport(): AnalysisReport | null {
  const res = runAnalysisSync(
    {
      title: DEFAULT_PRESET.title,
      endpointSignature: DEFAULT_PRESET.endpointSignature,
      httpMethod: DEFAULT_PRESET.httpMethod,
      baselineText: JSON.stringify(DEFAULT_PRESET.baseline, null, 2),
      observedText: JSON.stringify(DEFAULT_PRESET.observed, null, 2),
      maskMode: "format-preserving",
      enablePiiMasking: true,
    },
    false
  );
  return res.ok ? res : null;
}

export const App: React.FC = () => {
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    try {
      const saved = localStorage.getItem("cdrift_theme");
      if (saved === "light" || saved === "dark") return saved;
    } catch {
      // ignore
    }
    return "dark";
  });

  const [activeTab, setActiveTab] = useState<WorkspaceTab>("capture");
  const [presetId, setPresetId] = useState<string>(DEFAULT_PRESET.id);
  const [title, setTitle] = useState(DEFAULT_PRESET.title);
  const [endpointSignature, setEndpointSignature] = useState(
    DEFAULT_PRESET.endpointSignature
  );
  const [httpMethod, setHttpMethod] = useState<HttpMethod>(
    DEFAULT_PRESET.httpMethod
  );
  const [incidentNote, setIncidentNote] = useState(DEFAULT_PRESET.incidentNote);
  const [baselineText, setBaselineText] = useState(
    JSON.stringify(DEFAULT_PRESET.baseline, null, 2)
  );
  const [observedText, setObservedText] = useState(
    JSON.stringify(DEFAULT_PRESET.observed, null, 2)
  );
  const [enablePiiMasking, setEnablePiiMasking] = useState(true);
  const [maskMode, setMaskMode] = useState<MaskMode>("format-preserving");
  const [customRules, setCustomRules] = useState<ReplayRule[] | undefined>(
    undefined
  );

  const [report, setReport] = useState<AnalysisReport | null>(buildInitialReport);
  const [error, setError] = useState<AnalysisError | null>(null);
  const [snapshots, setSnapshots] = useState<VaultSnapshot[]>([]);
  const [runtime, setRuntime] = useState<AmplifyRuntimeStatus>({
    mode: "local-edge-sandbox",
    configured: false,
    authStatus: "anonymous-local",
    note: "Local-Only IndexedDB Sandbox (no cloud backend attached).",
  });
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);
  const [vaultDeleteError, setVaultDeleteError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: "success" | "error" } | null>(null);

  const showToast = useCallback((msg: string, tone: "success" | "error" = "success") => {
    setToast({ msg, tone });
    setTimeout(() => {
      setToast((cur) => (cur?.msg === msg ? null : cur));
    }, 3600);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("cdrift_theme", theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [activeTab]);

  const refreshCloudAndVault = useCallback(async () => {
    const nextRuntime = await detectAmplifyRuntime(true);
    setRuntime(nextRuntime);
    const nextSnaps = await listVaultSnapshots();
    setSnapshots(nextSnaps);
  }, []);

  // Hydrate shared URL hash, IndexedDB vault, and Amplify runtime status on boot
  useEffect(() => {
    const shared = decodeShareableHash(window.location.hash);
    if (shared) {
      setTitle(shared.title);
      setBaselineText(shared.baseline);
      setObservedText(shared.observed);
      setIncidentNote("Loaded from shared zero-knowledge snapshot URL.");
      setPresetId("custom");
    }
    void detectAmplifyRuntime().then(async (rt) => {
      setRuntime(rt);
      setSnapshots(await listVaultSnapshots());
    });
  }, []);

  // Run WebWorker analysis whenever inputs or adapter rules change
  const runAnalysis = useCallback(
    async (rulesOverride?: ReplayRule[]) => {
      const outcome = await driftWorkerClient.analyze({
        title,
        endpointSignature,
        httpMethod,
        baselineText,
        observedText,
        maskMode,
        enablePiiMasking,
        customRules: rulesOverride,
      });
      if (outcome.ok) {
        setReport(outcome);
        setError(null);
      } else {
        setError(outcome);
      }
    },
    [
      title,
      endpointSignature,
      httpMethod,
      baselineText,
      observedText,
      maskMode,
      enablePiiMasking,
    ]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void runAnalysis(customRules);
    }, 140);
    return () => clearTimeout(timer);
  }, [runAnalysis, customRules]);

  const handleSelectPreset = (id: string) => {
    const found = SCENARIO_PRESETS.find((p) => p.id === id);
    if (!found) return;
    setPresetId(found.id);
    setTitle(found.title);
    setEndpointSignature(found.endpointSignature);
    setHttpMethod(found.httpMethod);
    setIncidentNote(found.incidentNote);
    setBaselineText(JSON.stringify(found.baseline, null, 2));
    setObservedText(JSON.stringify(found.observed, null, 2));
    setCustomRules(undefined);
    showToast(`Loaded incident preset: ${found.title}`);
  };

  const handleFormatBoth = () => {
    try {
      setBaselineText(JSON.stringify(JSON.parse(baselineText), null, 2));
      setObservedText(JSON.stringify(JSON.parse(observedText), null, 2));
      showToast("Formatted both JSON payloads");
    } catch {
      showToast("Fix JSON syntax errors before formatting");
    }
  };

  const handleSwapPayloads = () => {
    setBaselineText(observedText);
    setObservedText(baselineText);
    setCustomRules(undefined);
    showToast("Swapped Baseline and Observed payloads");
  };

  const effectiveRules = customRules ?? report?.suggestedRules ?? [];

  const handleToggleRule = (ruleId: string) => {
    const next = effectiveRules.map((r) =>
      r.id === ruleId ? { ...r, enabled: !r.enabled } : r
    );
    setCustomRules(next);
  };

  const handleSaveSnapshot = useCallback(async () => {
    if (!report) {
      showToast("Fix JSON syntax before saving snapshot");
      return;
    }
    if (report.exportLocked) {
      showToast("PII Scrubbing Paused — Export Locked. Re-enable Auto-Redaction before saving.");
      return;
    }
    const snap: VaultSnapshot = {
      id: `snap-${Date.now()}`,
      workspaceSlug: "default-workspace",
      title,
      endpointSignature,
      httpMethod,
      severityScore: report.severityScore,
      gateVerdict: report.gateVerdict,
      breakingCount: report.breakingCount,
      warningCount: report.warningCount,
      safeAdditiveCount: report.safeAdditiveCount,
      piiScrubbedCount: report.piiRedactedCount,
      piiVerified: report.piiVerified,
      maskedBaselineJson: JSON.stringify(report.maskedBaseline, null, 2),
      maskedObservedJson: JSON.stringify(report.maskedObserved, null, 2),
      baselineSchemaJson: JSON.stringify(report.baselineSchema),
      observedSchemaJson: JSON.stringify(report.observedSchema),
      diffEntriesJson: JSON.stringify(report.changes),
      replayRulesJson: JSON.stringify(effectiveRules),
      diffCount: report.changes.length,
      workerDurationMs: report.durationMs,
      storageTier: runtime.authStatus === "signed-in" ? "amplify-cloud" : "local-indexeddb",
      createdAt: new Date().toISOString(),
    };
    const res = await saveVaultSnapshot(snap);
    if (res.blockedReason) {
      showToast(res.blockedReason);
      return;
    }
    const updated = await listVaultSnapshots();
    setSnapshots(updated);
    showToast(
      res.cloudSynced
        ? "Saved masked snapshot to AWS Amplify Data + IndexedDB"
        : "Saved masked snapshot to Local IndexedDB Vault"
    );
  }, [report, title, endpointSignature, httpMethod, effectiveRules, runtime.authStatus, showToast]);

  const handleLoadSnapshot = (snap: VaultSnapshot) => {
    setPresetId("custom");
    setTitle(snap.title);
    setEndpointSignature(snap.endpointSignature);
    setHttpMethod(snap.httpMethod);
    setBaselineText(snap.maskedBaselineJson);
    setObservedText(snap.maskedObservedJson);
    setIncidentNote(`Restored masked snapshot saved on ${new Date(snap.createdAt).toLocaleString()}.`);
    setCustomRules(undefined);
    setActiveTab("diff");
    showToast(`Loaded vault snapshot: ${snap.title}`);
  };

  const handleDeleteSnapshot = async (snap: VaultSnapshot) => {
    setVaultDeleteError(null);
    const res = await deleteVaultSnapshot(snap.id, snap.remoteId);
    setSnapshots(await listVaultSnapshots());
    if (!res.deleted) {
      const errMsg = `${res.error ?? "Amplify Cloud delete failed."} Your local snapshot was kept intact so you can retry.`;
      setVaultDeleteError(errMsg);
      showToast(errMsg, "error");
      return;
    }
    showToast(
      res.cloudDeleted
        ? "Deleted snapshot from Amplify Cloud and Local Vault"
        : "Deleted snapshot from local vault"
    );
  };

  const handleCopyShareLink = async () => {
    if (!report) return;
    if (report.exportLocked) {
      showToast("PII Scrubbing Paused — Export Locked. Re-enable Auto-Redaction before sharing.");
      return;
    }
    try {
      const hash = encodeShareableHash(
        JSON.stringify(report.maskedBaseline, null, 2),
        JSON.stringify(report.maskedObserved, null, 2),
        title
      );
      const fullUrl = `${window.location.origin}${window.location.pathname}${hash}`;
      try {
        await navigator.clipboard.writeText(fullUrl);
        showToast("Copied zero-knowledge masked share URL");
      } catch {
        window.location.hash = hash;
        showToast("Updated URL hash with masked share snapshot");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Share URL blocked by Zero-Knowledge Guard");
    }
  };

  const handleExportZip = async () => {
    if (!report) return;
    if (report.exportLocked) {
      showToast("PII Scrubbing Paused — Export Locked. Re-enable Auto-Redaction to export ZIP.");
      return;
    }
    setExportingZip(true);
    try {
      const info = await exportRegressionBundleZip(title, report);
      showToast(`Exported ${info.filename} (${info.fileCount} files)`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "ZIP export failed");
    } finally {
      setExportingZip(false);
    }
  };

  // Keyboard shortcuts (safe when typing inside inputs/textareas)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditor =
        target &&
        (target.tagName === "TEXTAREA" ||
          target.tagName === "INPUT" ||
          target.tagName === "SELECT");

      if (e.key === "Escape") {
        setShortcutsOpen(false);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void runAnalysis(customRules);
        showToast("Re-ran WebWorker contract analysis");
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSaveSnapshot();
        return;
      }
      if (inEditor) return;

      if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      } else if (e.key === "1") setActiveTab("capture");
      else if (e.key === "2") setActiveTab("diff");
      else if (e.key === "3") setActiveTab("codegen");
      else if (e.key === "4") setActiveTab("replay");
      else if (e.key === "5") setActiveTab("vault");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [runAnalysis, customRules, handleSaveSnapshot, showToast]);

  const exportLocked = Boolean(report?.exportLocked);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand-wrap">
            <BrandMark size={30} />
            <div>
              <div className="brand-title">ContractDrift Studio</div>
              <div className="brand-sub">API Contract Time-Machine</div>
            </div>
          </div>

          <div className="preset-picker">
            <select
              aria-label="Incident preset scenario"
              className="preset-select"
              value={presetId}
              onChange={(e) => handleSelectPreset(e.target.value)}
            >
              {SCENARIO_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  [{p.category}] {p.title}
                </option>
              ))}
              {presetId === "custom" && (
                <option value="custom">[Custom] {title}</option>
              )}
            </select>
          </div>
        </div>

        <div className="topbar-right">
          <span
            data-testid="header-pii-badge"
            className={`badge ${exportLocked ? "badge-danger" : "badge-cyan"} hide-mobile`}
          >
            {exportLocked ? <ShieldAlert size={12} /> : <ShieldCheck size={12} />}
            {exportLocked
              ? "PII Scrubbing Paused — Export Locked"
              : `PII Redacted: ${report ? report.piiRedactedCount : 0} fields`}
          </span>

          <span
            className={`badge ${
              runtime.mode === "amplify-cloud" ? "badge-success" : "badge-neutral"
            } hide-mobile`}
          >
            {runtime.mode === "amplify-cloud"
              ? runtime.authStatus === "signed-in"
                ? "Amplify Cloud Synced"
                : "Amplify Cloud (Guest)"
              : "Local Sandbox $0"}
          </span>

          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={handleExportZip}
            disabled={!report || exportingZip || exportLocked}
            title={
              exportLocked
                ? "Re-enable Auto-Redaction before exporting payloads with PII"
                : "Export 11-file regression bundle ZIP"
            }
            data-testid="topbar-export-zip"
          >
            {exportLocked ? <Lock size={13} /> : <FileArchive size={13} />}
            <span>{exportLocked ? "Export Locked" : "Export ZIP"}</span>
          </button>

          <button
            type="button"
            className="btn btn-icon btn-ghost"
            aria-label="Toggle color theme"
            onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
          >
            {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
          </button>

          <button
            type="button"
            className="btn btn-icon btn-ghost"
            aria-label="Keyboard shortcuts"
            onClick={() => setShortcutsOpen(true)}
          >
            <Keyboard size={15} />
          </button>
        </div>
      </header>

      <div className="workspace-body">
        <aside className="sidebar" aria-label="Workspace Navigation">
          <div>
            <div className="nav-section-label">Workbench Pipeline</div>
            <nav className="nav-list">
              <button
                type="button"
                className={`nav-item ${activeTab === "capture" ? "active" : ""}`}
                onClick={() => setActiveTab("capture")}
                data-testid="nav-capture"
              >
                <span className="nav-item-left">
                  <FileJson2 size={15} />
                  <span>Payload &amp; PII</span>
                </span>
                <span className={`nav-pill ${exportLocked ? "alert" : ""}`}>
                  {report
                    ? exportLocked
                      ? `${report.piiUnmaskedCount}!`
                      : report.piiRedactedCount
                    : 0}
                </span>
              </button>

              <button
                type="button"
                className={`nav-item ${activeTab === "diff" ? "active" : ""}`}
                onClick={() => setActiveTab("diff")}
                data-testid="nav-diff"
              >
                <span className="nav-item-left">
                  <GitCompareArrows size={15} />
                  <span>AST State Diff</span>
                </span>
                <span className={`nav-pill ${report && report.breakingCount > 0 ? "alert" : "ok"}`}>
                  {report ? report.breakingCount : 0}
                </span>
              </button>

              <button
                type="button"
                className={`nav-item ${activeTab === "codegen" ? "active" : ""}`}
                onClick={() => setActiveTab("codegen")}
                data-testid="nav-codegen"
              >
                <span className="nav-item-left">
                  <Code2 size={15} />
                  <span>Test Codegen</span>
                </span>
                <span className="nav-pill" data-testid="nav-codegen-count">5</span>
              </button>

              <button
                type="button"
                className={`nav-item ${activeTab === "replay" ? "active" : ""}`}
                onClick={() => setActiveTab("replay")}
                data-testid="nav-replay"
              >
                <span className="nav-item-left">
                  <PlayCircle size={15} />
                  <span>Replay Sandbox</span>
                </span>
                <span className={`nav-pill ${report?.replay.passedAfter ? "ok" : "alert"}`}>
                  {report?.replay.passedAfter ? "PASS" : "FAIL"}
                </span>
              </button>

              <button
                type="button"
                className={`nav-item ${activeTab === "vault" ? "active" : ""}`}
                onClick={() => setActiveTab("vault")}
                data-testid="nav-vault"
              >
                <span className="nav-item-left">
                  <Database size={15} />
                  <span>Amplify Vault</span>
                </span>
                <span className="nav-pill">{snapshots.length}</span>
              </button>
            </nav>
          </div>

          <div className="edge-telemetry" aria-label="Edge Compute Telemetry">
            <div className="nav-section-label" style={{ padding: 0 }}>
              Free Tier Telemetry
            </div>
            <div className="edge-telemetry-row">
              <span>Compute Cost</span>
              <strong style={{ color: "var(--success)" }}>$0.00 / 1k</strong>
            </div>
            <div className="edge-telemetry-row">
              <span>Engine Mode</span>
              <strong>{report?.workerUsed ? "WebWorker" : "Local Sync"}</strong>
            </div>
            <div className="edge-telemetry-row">
              <span>Last Audit</span>
              <strong>{report ? `${report.durationMs.toFixed(2)} ms` : "—"}</strong>
            </div>
            <div className="edge-telemetry-row">
              <span>PII Shield</span>
              <strong style={{ color: exportLocked ? "var(--danger)" : "var(--cyan)" }}>
                {exportLocked ? "Paused (Locked)" : "Zero-Knowledge"}
              </strong>
            </div>
          </div>
        </aside>

        <main className="main-stage">
          {report && (
            <section className="kpi-ribbon" aria-label="Contract Audit KPIs">
              <div className="kpi-card">
                <div className="kpi-label">CI Gate Verdict</div>
                <div
                  data-testid="kpi-verdict"
                  className={`kpi-value ${
                    report.gateVerdict === "BLOCK_CI"
                      ? "danger"
                      : report.gateVerdict === "WARN"
                      ? "warning"
                      : "success"
                  }`}
                >
                  {report.gateVerdict}
                </div>
                <div className="kpi-sub">Severity Index {report.severityScore}/100</div>
              </div>

              <div className="kpi-card">
                <div className="kpi-label">Breaking Drifts</div>
                <div
                  data-testid="kpi-breaking"
                  className={`kpi-value ${report.breakingCount > 0 ? "danger" : "success"}`}
                >
                  {report.breakingCount}
                </div>
                <div className="kpi-sub">
                  {report.warningCount} warn / {report.safeAdditiveCount} safe additive
                </div>
              </div>

              <div className="kpi-card">
                <div className="kpi-label">PII Redacted</div>
                <div
                  data-testid="kpi-pii"
                  className={`kpi-value ${exportLocked ? "danger" : "cyan"}`}
                >
                  {report.piiRedactedCount}
                </div>
                <div className="kpi-sub" data-testid="kpi-pii-sub">
                  {exportLocked
                    ? "PII Scrubbing Paused — Export Locked"
                    : `PII Redacted: ${report.piiRedactedCount} fields`}
                </div>
              </div>

              <div className="kpi-card">
                <div className="kpi-label">Replay Recovery</div>
                <div
                  data-testid="kpi-replay"
                  className={`kpi-value ${report.replay.passedAfter ? "success" : "danger"}`}
                >
                  {report.replay.passedBefore ? "CLEAN" : report.replay.passedAfter ? "FIXED" : "BROKEN"}
                </div>
                <div className="kpi-sub">
                  {report.replay.beforeErrors.length} err -&gt; {report.replay.afterErrors.length} err
                </div>
              </div>

              <div className="kpi-card">
                <div className="kpi-label">Cloud Marginal Cost</div>
                <div className="kpi-value success">$0.00</div>
                <div className="kpi-sub">Amplify Free Tier + WebWorker</div>
              </div>
            </section>
          )}

          {report && (
            <StateMachineFlow
              stages={report.stateMachine}
              workerUsed={report.workerUsed}
              durationMs={report.durationMs}
            />
          )}

          {activeTab === "capture" && (
            <CaptureView
              title={title}
              endpointSignature={endpointSignature}
              httpMethod={httpMethod}
              baselineText={baselineText}
              observedText={observedText}
              enablePiiMasking={enablePiiMasking}
              maskMode={maskMode}
              report={report}
              error={error}
              incidentNote={incidentNote}
              onTitleChange={setTitle}
              onEndpointChange={setEndpointSignature}
              onMethodChange={setHttpMethod}
              onBaselineChange={(v) => {
                setBaselineText(v);
                setCustomRules(undefined);
              }}
              onObservedChange={(v) => {
                setObservedText(v);
                setCustomRules(undefined);
              }}
              onToggleMasking={setEnablePiiMasking}
              onMaskModeChange={setMaskMode}
              onFormatBoth={handleFormatBoth}
              onSwapPayloads={handleSwapPayloads}
              onRunNow={() => void runAnalysis(customRules)}
              onJumpToDiff={() => setActiveTab("diff")}
            />
          )}

          {activeTab === "diff" && report && (
            <DiffView
              report={report}
              onJumpToReplay={() => setActiveTab("replay")}
              onJumpToCodegen={() => setActiveTab("codegen")}
            />
          )}

          {activeTab === "codegen" && report && (
            <CodegenView
              report={report}
              onExportZip={handleExportZip}
              exportingZip={exportingZip}
            />
          )}

          {activeTab === "replay" && report && (
            <ReplayView
              report={report}
              rules={effectiveRules}
              onToggleRule={handleToggleRule}
              onEnableAll={() =>
                setCustomRules(effectiveRules.map((r) => ({ ...r, enabled: true })))
              }
              onDisableAll={() =>
                setCustomRules(effectiveRules.map((r) => ({ ...r, enabled: false })))
              }
              onResetRules={() => setCustomRules(undefined)}
            />
          )}

          {activeTab === "vault" && (
            <VaultView
              runtime={runtime}
              snapshots={snapshots}
              exportLocked={exportLocked}
              deleteError={vaultDeleteError}
              onDismissDeleteError={() => setVaultDeleteError(null)}
              onSaveCurrent={handleSaveSnapshot}
              onLoadSnapshot={handleLoadSnapshot}
              onDeleteSnapshot={handleDeleteSnapshot}
              onCopyShareLink={handleCopyShareLink}
              onAuthStateChanged={refreshCloudAndVault}
              onNotify={showToast}
            />
          )}
        </main>
      </div>

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      {toast && (
        <div
          className="toast-banner"
          role={toast.tone === "error" ? "alert" : "status"}
          aria-live="polite"
          data-testid="toast-banner"
          style={toast.tone === "error" ? { borderColor: "var(--danger)" } : undefined}
        >
          {toast.tone === "error" ? (
            <ShieldAlert size={15} color="var(--danger)" />
          ) : (
            <CheckCircle2 size={15} color="var(--success)" />
          )}
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
};
