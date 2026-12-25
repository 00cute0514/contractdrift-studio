import React from "react";
import type { StateMachineStage } from "../engine/types";
import { AlertTriangle, CheckCircle2, ShieldCheck, Workflow } from "lucide-react";

interface Props {
  stages: StateMachineStage[];
  workerUsed: boolean;
  durationMs: number;
}

export const StateMachineFlow: React.FC<Props> = ({ stages, workerUsed, durationMs }) => {
  return (
    <section className="panel" aria-label="Contract Drift State Machine">
      <div className="panel-header">
        <h2 className="panel-title">
          <Workflow size={16} color="var(--accent-primary)" />
          Deterministic Contract State Machine
        </h2>
        <div className="panel-actions">
          <span className="badge badge-cyan">
            <ShieldCheck size={12} />
            {workerUsed ? "WebWorker Isolated" : "Local Sync Engine"}
          </span>
          <span className="badge badge-neutral mono num">{durationMs.toFixed(2)} ms</span>
        </div>
      </div>
      <div className="sm-pipeline">
        {stages.map((st, idx) => (
          <div key={st.id} className={`sm-node ${st.status}`}>
            <div className="sm-step-tag" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>Stage 0{idx + 1}</span>
              {st.status === "alert" ? (
                <AlertTriangle size={13} color="var(--danger)" />
              ) : (
                <CheckCircle2 size={13} color={st.status === "warn" ? "var(--warning)" : "var(--success)"} />
              )}
            </div>
            <div className="sm-label">{st.label}</div>
            <div className="sm-metric">{st.metric}</div>
          </div>
        ))}
      </div>
    </section>
  );
};
