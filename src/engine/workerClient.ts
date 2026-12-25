import type { AnalysisOutcome, AnalysisRequest } from "./types";
import { runAnalysisSync } from "./analyze";

class DriftWorkerClient {
  private worker: Worker | null = null;
  private reqSeq = 0;
  private pending = new Map<number, (outcome: AnalysisOutcome) => void>();

  private ensureWorker(): Worker | null {
    if (typeof Worker === "undefined") return null;
    if (this.worker) return this.worker;
    try {
      const w = new Worker(new URL("./drift.worker.ts", import.meta.url), {
        type: "module",
      });
      w.onmessage = (ev: MessageEvent<{ id: number; outcome: AnalysisOutcome }>) => {
        const resolver = this.pending.get(ev.data.id);
        if (resolver) {
          this.pending.delete(ev.data.id);
          resolver(ev.data.outcome);
        }
      };
      w.onerror = () => {
        // Fallback safely if worker fails in restricted iframe/CSP environments
        this.worker = null;
      };
      this.worker = w;
      return w;
    } catch {
      return null;
    }
  }

  public analyze(request: AnalysisRequest): Promise<AnalysisOutcome> {
    const w = this.ensureWorker();
    if (!w) {
      return Promise.resolve(runAnalysisSync(request, false));
    }
    const id = ++this.reqSeq;
    return new Promise<AnalysisOutcome>((resolve) => {
      const timeout = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          resolve(runAnalysisSync(request, false));
        }
      }, 4500);
      this.pending.set(id, (outcome) => {
        clearTimeout(timeout);
        resolve(outcome);
      });
      w.postMessage({ id, request });
    });
  }
}

export const driftWorkerClient = new DriftWorkerClient();
