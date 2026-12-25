import type { AnalysisOutcome, AnalysisRequest, JsonValue } from "./types";
import { containsUnmaskedPii, scrubPayloadPii } from "./piiScrubber";
import { inferJsonSchema } from "./schemaInfer";
import { computeContractDiff } from "./contractDiff";
import { runReplaySandbox } from "./replayRunner";
import { generateContractArtifacts } from "./testGenerator";

function parseJsonWithLocation(
  raw: string,
  side: "baseline" | "observed"
): { ok: true; value: JsonValue } | { ok: false; side: "baseline" | "observed"; message: string; line?: number; column?: number } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      side,
      message: `${side === "baseline" ? "Baseline" : "Observed"} JSON payload is empty.`,
      line: 1,
      column: 1,
    };
  }
  try {
    const parsed = JSON.parse(trimmed) as JsonValue;
    return { ok: true, value: parsed };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid JSON syntax";
    let line: number | undefined;
    let column: number | undefined;
    const posMatch = message.match(/position\s+(\d+)/i);
    if (posMatch) {
      const pos = Number(posMatch[1]);
      const prefix = trimmed.slice(0, pos);
      const lines = prefix.split("\n");
      line = lines.length;
      column = lines[lines.length - 1].length + 1;
    }
    return { ok: false, side, message, line, column };
  }
}

export function runAnalysisSync(
  req: AnalysisRequest,
  workerUsed = false
): AnalysisOutcome {
  const t0 = performance.now();

  const bParsed = parseJsonWithLocation(req.baselineText, "baseline");
  if (!bParsed.ok) return bParsed;

  const oParsed = parseJsonWithLocation(req.observedText, "observed");
  if (!oParsed.ok) return oParsed;

  const bScrub = scrubPayloadPii(
    bParsed.value,
    "baseline",
    req.maskMode,
    req.enablePiiMasking
  );
  const oScrub = scrubPayloadPii(
    oParsed.value,
    "observed",
    req.maskMode,
    req.enablePiiMasking
  );

  const allPii = [...bScrub.detections, ...oScrub.detections];
  const piiRedactedCount = bScrub.redactedCount + oScrub.redactedCount;
  const piiUnmaskedCount = allPii.filter((d) => !d.redacted).length;
  const hasRawPii =
    piiUnmaskedCount > 0 ||
    containsUnmaskedPii(bScrub.masked) ||
    containsUnmaskedPii(oScrub.masked);
  const piiVerified = req.enablePiiMasking && !hasRawPii;
  const exportLocked = hasRawPii;

  const baselineSchema = inferJsonSchema(bScrub.masked, `${req.title} Baseline`);
  const observedSchema = inferJsonSchema(oScrub.masked, `${req.title} Observed`);

  const diff = computeContractDiff(
    baselineSchema,
    observedSchema,
    bScrub.masked,
    oScrub.masked,
    piiRedactedCount,
    piiUnmaskedCount
  );

  const activeRules = req.customRules ?? diff.suggestedRules;
  const replay = runReplaySandbox(baselineSchema, oScrub.masked, activeRules);

  const generated = generateContractArtifacts({
    title: req.title,
    endpointSignature: req.endpointSignature,
    httpMethod: req.httpMethod,
    baselineSchema,
    maskedBaseline: bScrub.masked,
    maskedObserved: oScrub.masked,
    changes: diff.changes,
    piiDetections: allPii,
    piiRedactedCount,
    piiUnmaskedCount,
    piiVerified,
    exportLocked,
    rules: activeRules,
    severityScore: diff.severityScore,
    gateVerdict: diff.gateVerdict,
  });

  const durationMs = Math.max(0.1, Number((performance.now() - t0).toFixed(2)));

  return {
    ok: true,
    workerUsed,
    durationMs,
    baselineSchema,
    observedSchema,
    maskedBaseline: bScrub.masked,
    maskedObserved: oScrub.masked,
    piiDetections: allPii,
    piiRedactedCount,
    piiUnmaskedCount,
    piiVerified,
    exportLocked,
    changes: diff.changes,
    breakingCount: diff.breakingCount,
    warningCount: diff.warningCount,
    safeAdditiveCount: diff.safeAdditiveCount,
    severityScore: diff.severityScore,
    gateVerdict: diff.gateVerdict,
    stateMachine: diff.stateMachine,
    suggestedRules: diff.suggestedRules,
    replay,
    generated,
  };
}
