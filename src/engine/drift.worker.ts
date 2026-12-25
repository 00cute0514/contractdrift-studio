import type { AnalysisOutcome, AnalysisRequest } from "./types";
import { runAnalysisSync } from "./analyze";

interface WorkerMessage {
  id: number;
  request: AnalysisRequest;
}

self.onmessage = (event: MessageEvent<WorkerMessage>) => {
  const { id, request } = event.data;
  try {
    const outcome: AnalysisOutcome = runAnalysisSync(request, true);
    self.postMessage({ id, outcome });
  } catch (err) {
    const outcome: AnalysisOutcome = {
      ok: false,
      side: "engine",
      message: err instanceof Error ? err.message : "Worker execution failed",
    };
    self.postMessage({ id, outcome });
  }
};
