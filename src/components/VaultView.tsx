import React, { useMemo, useState } from "react";
import type { VaultSnapshot } from "../engine/types";
import {
  confirmCognitoSignUp,
  signInWithCognito,
  signOutCognito,
  signUpWithCognito,
  type AmplifyRuntimeStatus,
} from "../services/amplifyBridge";
import { estimateAmplifyFreeTierCost } from "../services/costModel";
import {
  Cloud,
  Cpu,
  Database,
  DollarSign,
  KeyRound,
  Link2,
  Lock,
  LogIn,
  LogOut,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";

const AMPLIFY_SCHEMA_PREVIEW = `// amplify/data/resource.ts (AWS Amplify Gen 2 Free Tier)
const schema = a.schema({
  ContractSnapshot: a.model({
    workspaceSlug: a.string().required(),
    title: a.string().required(),
    endpointSignature: a.string().required(),
    severityScore: a.integer().required(),
    gateVerdict: a.enum(["PASS", "WARN", "BLOCK_CI"]),
    piiScrubbedCount: a.integer().required(),
    piiVerified: a.boolean().required(),
    maskedBaselineJson: a.string().required(),
    maskedObservedJson: a.string().required(),
    diffEntriesJson: a.string().required(),
    replayRulesJson: a.string(),
  }).authorization((allow) => [
    allow.owner(),
    allow.publicApiKey().to(["read"]),
  ]),
});`;

type AuthModalMode = "signin" | "signup" | "confirm";

interface Props {
  runtime: AmplifyRuntimeStatus;
  snapshots: VaultSnapshot[];
  exportLocked: boolean;
  deleteError?: string | null;
  onDismissDeleteError?: () => void;
  onSaveCurrent: () => void;
  onLoadSnapshot: (snap: VaultSnapshot) => void;
  onDeleteSnapshot: (snap: VaultSnapshot) => void;
  onCopyShareLink: () => void;
  onAuthStateChanged: () => Promise<void>;
  onNotify: (msg: string, tone?: "success" | "error") => void;
}

export const VaultView: React.FC<Props> = ({
  runtime,
  snapshots,
  exportLocked,
  deleteError,
  onDismissDeleteError,
  onSaveCurrent,
  onLoadSnapshot,
  onDeleteSnapshot,
  onCopyShareLink,
  onAuthStateChanged,
  onNotify,
}) => {
  const [sessions, setSessions] = useState(1000);
  const [payloadKb, setPayloadKb] = useState(12);
  const [savedPerMonth, setSavedPerMonth] = useState(250);
  const [teamMembers, setTeamMembers] = useState(25);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<AuthModalMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmCode, setConfirmCode] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authFeedback, setAuthFeedback] = useState<string | null>(null);

  const cost = useMemo(
    () =>
      estimateAmplifyFreeTierCost({
        monthlySessions: sessions,
        avgPayloadKb: payloadKb,
        savedSnapshotsPerMonth: savedPerMonth,
        activeTeamMembers: teamMembers,
      }),
    [sessions, payloadKb, savedPerMonth, teamMembers]
  );

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthFeedback(null);
    try {
      if (authMode === "signin") {
        const res = await signInWithCognito(email, password);
        setAuthFeedback(res.message);
        if (res.needsConfirmation) {
          setAuthMode("confirm");
        } else if (res.ok) {
          await onAuthStateChanged();
          onNotify(res.message);
          setAuthModalOpen(false);
          setPassword("");
        }
      } else if (authMode === "signup") {
        const res = await signUpWithCognito(email, password);
        setAuthFeedback(res.message);
        if (res.ok && res.needsConfirmation) {
          setAuthMode("confirm");
        }
      } else {
        const res = await confirmCognitoSignUp(email, confirmCode);
        setAuthFeedback(res.message);
        if (res.ok) {
          setAuthMode("signin");
          setConfirmCode("");
        }
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    try {
      const res = await signOutCognito();
      await onAuthStateChanged();
      onNotify(res.message);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSyncRefresh = async () => {
    setAuthBusy(true);
    try {
      await onAuthStateChanged();
      onNotify(
        runtime.authStatus === "signed-in"
          ? "Synced snapshots with AWS Amplify Data + IndexedDB"
          : "Refreshed Local IndexedDB Vault"
      );
    } finally {
      setAuthBusy(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <section className="panel" aria-label="Snapshot Vault">
        <div className="panel-header">
          <h2 className="panel-title">
            <Database size={16} color="var(--accent-primary)" />
            Zero-Knowledge Snapshot Vault (IndexedDB + AWS Amplify Gen 2 Data)
          </h2>
          <div className="panel-actions">
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={handleSyncRefresh}
              disabled={authBusy}
            >
              <RefreshCw size={13} />
              Sync Vault
            </button>
            {runtime.authStatus === "signed-in" ? (
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleSignOut}
                disabled={authBusy}
                data-testid="cognito-signout-btn"
              >
                <LogOut size={13} />
                Sign Out
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setAuthFeedback(null);
                  setAuthMode("signin");
                  setAuthModalOpen(true);
                }}
                data-testid="cognito-auth-open-btn"
              >
                <LogIn size={13} />
                Cognito Sign In
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              onClick={onCopyShareLink}
              disabled={exportLocked}
              data-testid="vault-copy-share-btn"
            >
              {exportLocked ? <Lock size={13} /> : <Link2 size={13} />}
              {exportLocked ? "Share Locked" : "Copy Shareable URL"}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={onSaveCurrent}
              disabled={exportLocked}
              data-testid="vault-save-btn"
            >
              {exportLocked ? <Lock size={13} /> : <Save size={13} />}
              {exportLocked ? "Save Locked" : "Save Masked Snapshot"}
            </button>
          </div>
        </div>

        <div className="panel-body">
          {exportLocked && (
            <div className="error-banner" role="alert" style={{ marginBottom: 14 }}>
              <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 1 }} />
              <div>
                <strong>PII Scrubbing Paused — Export Locked</strong>
                <div style={{ fontSize: 12, marginTop: 2, fontWeight: 500 }}>
                  Zero-Knowledge Guard detected unmasked PII in the active payload. Local Vault writes, shareable URL hashes, and Amplify Cloud sync are blocked until Auto-Redaction is re-enabled.
                </div>
              </div>
            </div>
          )}

          {deleteError && (
            <div
              className="error-banner"
              role="alert"
              data-testid="vault-delete-error"
              style={{ marginBottom: 14, justifyContent: "space-between", alignItems: "center" }}
            >
              <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                <div>
                  <strong>Remote Cloud Delete Failed — Local Snapshot Preserved</strong>
                  <div style={{ fontSize: 12, marginTop: 2, fontWeight: 500 }}>
                    {deleteError}
                  </div>
                </div>
              </div>
              {onDismissDeleteError && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  aria-label="Dismiss delete error"
                  onClick={onDismissDeleteError}
                >
                  <X size={13} />
                </button>
              )}
            </div>
          )}

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 10,
              padding: "11px 13px",
              borderRadius: 10,
              background: "var(--bg-inset)",
              border: "1px solid var(--border-subtle)",
              marginBottom: 14,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span
                data-testid="vault-runtime-badge"
                className={`badge ${
                  runtime.mode === "amplify-cloud"
                    ? runtime.authStatus === "signed-in"
                      ? "badge-success"
                      : "badge-warning"
                    : "badge-cyan"
                }`}
              >
                <Cloud size={12} />
                {runtime.mode === "amplify-cloud"
                  ? runtime.authStatus === "signed-in"
                    ? `Cognito Synced (${runtime.userEmail ?? "Signed In"})`
                    : "Amplify Cloud Connected (Guest Mode)"
                  : "Local-Only IndexedDB Sandbox"}
              </span>
              <span style={{ fontSize: 12.2, color: "var(--text-secondary)" }}>
                {runtime.note}
              </span>
            </div>
            <span className={`badge ${exportLocked ? "badge-danger" : "badge-success"}`}>
              {exportLocked ? <ShieldAlert size={12} /> : <ShieldCheck size={12} />}
              {exportLocked ? "Unmasked PII Blocked" : "Plaintext PII Upload Blocked"}
            </span>
          </div>

          {snapshots.length === 0 ? (
            <div
              style={{
                padding: 20,
                borderRadius: 10,
                background: "var(--bg-inset)",
                textAlign: "center",
                color: "var(--text-secondary)",
                fontSize: 12.5,
              }}
            >
              No snapshots saved yet. Click <strong>Save Masked Snapshot</strong> to persist the active scrubbed contract into IndexedDB (and bi-directionally sync to Amplify Data when signed in with Cognito).
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Snapshot</th>
                    <th>Verdict</th>
                    <th>PII Redacted</th>
                    <th>Storage</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshots.map((snap) => (
                    <tr key={snap.id}>
                      <td>
                        <div style={{ fontWeight: 700 }}>{snap.title}</div>
                        <div className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                          {snap.httpMethod} {snap.endpointSignature}
                        </div>
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            snap.gateVerdict === "BLOCK_CI"
                              ? "badge-danger"
                              : snap.gateVerdict === "WARN"
                              ? "badge-warning"
                              : "badge-success"
                          }`}
                        >
                          {snap.gateVerdict} ({snap.severityScore})
                        </span>
                      </td>
                      <td className="mono num">{snap.piiScrubbedCount} redacted</td>
                      <td>
                        <span
                          className={`badge mono ${
                            snap.storageTier === "amplify-cloud" ? "badge-success" : "badge-neutral"
                          }`}
                        >
                          {snap.storageTier}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => onLoadSnapshot(snap)}
                          >
                            Load
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            aria-label={`Delete snapshot ${snap.title}`}
                            onClick={() => onDeleteSnapshot(snap)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      <section className="panel" aria-label="AWS Amplify Free Tier Cost Estimator">
        <div className="panel-header">
          <h2 className="panel-title">
            <DollarSign size={16} color="var(--success)" />
            AWS Amplify Free Tier Cost Proof ($0.00 / 1,000 Sessions)
          </h2>
          <div className="panel-actions">
            <span className={`badge ${cost.fitsFreeTier ? "badge-success" : "badge-warning"} num`}>
              Est. Monthly: ${cost.totalMonthlyUsd.toFixed(2)} USD
            </span>
            <span className="badge badge-cyan num">
              Marginal / 1k Sessions: ${cost.marginalCostPer1kSessionsUsd.toFixed(2)}
            </span>
          </div>
        </div>

        <div className="panel-body">
          <div className="slider-grid">
            <label className="slider-field">
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                <span>Monthly Engineering Sessions</span>
                <strong className="mono num">{sessions.toLocaleString()}</strong>
              </div>
              <input
                type="range"
                min={100}
                max={25000}
                step={100}
                value={sessions}
                onChange={(e) => setSessions(Number(e.target.value))}
              />
            </label>

            <label className="slider-field">
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                <span>Saved Team Vault Snapshots / Mo</span>
                <strong className="mono num">{savedPerMonth.toLocaleString()}</strong>
              </div>
              <input
                type="range"
                min={10}
                max={5000}
                step={10}
                value={savedPerMonth}
                onChange={(e) => setSavedPerMonth(Number(e.target.value))}
              />
            </label>

            <label className="slider-field">
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                <span>Average JSON Payload Size</span>
                <strong className="mono num">{payloadKb} KB</strong>
              </div>
              <input
                type="range"
                min={2}
                max={256}
                step={2}
                value={payloadKb}
                onChange={(e) => setPayloadKb(Number(e.target.value))}
              />
            </label>

            <label className="slider-field">
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                <span>Active Signed-in Team Members</span>
                <strong className="mono num">{teamMembers.toLocaleString()}</strong>
              </div>
              <input
                type="range"
                min={1}
                max={1000}
                step={5}
                value={teamMembers}
                onChange={(e) => setTeamMembers(Number(e.target.value))}
              />
            </label>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {cost.items.map((item) => (
              <div key={item.service} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", fontSize: 12 }}>
                  <strong>{item.service}</strong>
                  <span className="mono num" style={{ color: "var(--text-secondary)" }}>
                    {item.usageDisplay} / {item.freeAllowance} ({item.utilizationPct}%) —{" "}
                    <strong style={{ color: item.estimatedCostUsd === 0 ? "var(--success)" : "var(--warning)" }}>
                      ${item.estimatedCostUsd.toFixed(2)}
                    </strong>
                  </span>
                </div>
                <div className="progress-track">
                  <div
                    className={`progress-fill ${item.utilizationPct > 80 ? "warn" : ""}`}
                    style={{ width: `${Math.max(2, item.utilizationPct)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="panel" aria-label="AWS Amplify Gen 2 Architecture">
        <div className="panel-header">
          <h2 className="panel-title">
            <Cpu size={16} color="var(--cyan)" />
            AWS Amplify Gen 2 Architecture (Cognito Auth + AppSync + DynamoDB)
          </h2>
          <span className="badge badge-neutral mono">ampx pipeline-deploy --outputs-out-dir public</span>
        </div>
        <div className="panel-body">
          <p style={{ margin: "0 0 10px", fontSize: 12.5, color: "var(--text-secondary)" }}>
            This repository ships a unified AWS Amplify Gen 2 TypeScript backend (<code>amplify/auth/resource.ts</code>, <code>amplify/data/resource.ts</code>, <code>amplify/backend.ts</code>, <code>amplify.yml</code>) using <code>--outputs-out-dir public</code> so Vite serves live Cognito and AppSync outputs cleanly after deployment.
          </p>
          <pre className="code-viewer" style={{ maxHeight: 240 }}>
            {AMPLIFY_SCHEMA_PREVIEW}
          </pre>
        </div>
      </section>

      {authModalOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="AWS Cognito Authentication"
          data-testid="cognito-auth-modal"
          onClick={() => setAuthModalOpen(false)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <h3 className="panel-title">
                <KeyRound size={15} color="var(--accent-primary)" />
                AWS Cognito Team Vault Auth
              </h3>
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                aria-label="Close Cognito auth modal"
                onClick={() => setAuthModalOpen(false)}
              >
                <X size={15} />
              </button>
            </div>
            <div className="panel-body">
              {runtime.mode !== "amplify-cloud" && (
                <div
                  style={{
                    marginBottom: 12,
                    padding: "10px 12px",
                    borderRadius: 9,
                    background: "var(--bg-inset)",
                    border: "1px solid var(--border-strong)",
                    fontSize: 12,
                    color: "var(--text-secondary)",
                  }}
                >
                  <strong>Local Sandbox Mode Active:</strong> No live Amplify backend is attached yet. Run{" "}
                  <code className="mono">npx ampx sandbox --outputs-out-dir public</code> or deploy via Amplify Hosting to activate Cognito sign-in and AppSync sync.
                </div>
              )}

              <div className="segmented" style={{ marginBottom: 14 }}>
                <button
                  type="button"
                  className={`seg-btn ${authMode === "signin" ? "active" : ""}`}
                  onClick={() => setAuthMode("signin")}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  className={`seg-btn ${authMode === "signup" ? "active" : ""}`}
                  onClick={() => setAuthMode("signup")}
                >
                  Sign Up
                </button>
                <button
                  type="button"
                  className={`seg-btn ${authMode === "confirm" ? "active" : ""}`}
                  onClick={() => setAuthMode("confirm")}
                >
                  Confirm Code
                </button>
              </div>

              <form onSubmit={handleAuthSubmit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span>Work Email</span>
                  <input
                    type="email"
                    required
                    className="input"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="engineer@company.com"
                  />
                </label>

                {authMode !== "confirm" ? (
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                    <span>Password</span>
                    <input
                      type="password"
                      required
                      minLength={8}
                      className="input"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 8 characters"
                    />
                  </label>
                ) : (
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                    <span>Email Verification Code</span>
                    <input
                      type="text"
                      required
                      className="input mono"
                      value={confirmCode}
                      onChange={(e) => setConfirmCode(e.target.value)}
                      placeholder="6-digit Cognito code"
                    />
                  </label>
                )}

                {authFeedback && (
                  <div
                    role="status"
                    style={{
                      padding: "8px 10px",
                      borderRadius: 8,
                      background: "var(--bg-inset)",
                      border: "1px solid var(--border-subtle)",
                      fontSize: 12,
                      color: "var(--text-primary)",
                    }}
                  >
                    {authFeedback}
                  </div>
                )}

                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => setAuthModalOpen(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-sm btn-primary"
                    disabled={authBusy}
                  >
                    {authMode === "signin" ? (
                      <>
                        <LogIn size={13} /> Sign In
                      </>
                    ) : authMode === "signup" ? (
                      <>
                        <UserPlus size={13} /> Create Account
                      </>
                    ) : (
                      <>
                        <ShieldCheck size={13} /> Verify Email
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
