import React from "react";
import { Keyboard, X } from "lucide-react";

interface Props {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS = [
  { key: "1 - 5", desc: "Switch workspace view (Capture, Diff, Codegen, Replay, Vault)" },
  { key: "Ctrl / Cmd + Enter", desc: "Force re-run WebWorker contract analysis" },
  { key: "Ctrl / Cmd + S", desc: "Save zero-knowledge masked snapshot to Vault" },
  { key: "?", desc: "Open or close keyboard shortcuts guide" },
  { key: "Esc", desc: "Close open modal dialog" },
];

export const ShortcutsModal: React.FC<Props> = ({ open, onClose }) => {
  if (!open) return null;
  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard Shortcuts"
      onClick={onClose}
    >
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="panel-header">
          <h3 className="panel-title">
            <Keyboard size={16} color="var(--accent-primary)" />
            Keyboard Shortcuts
          </h3>
          <button type="button" className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Close shortcuts">
            <X size={15} />
          </button>
        </div>
        <div className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {SHORTCUTS.map((s) => (
            <div
              key={s.key}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                paddingBottom: 8,
                borderBottom: "1px solid var(--border-subtle)",
              }}
            >
              <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>{s.desc}</span>
              <kbd className="kbd">{s.key}</kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
