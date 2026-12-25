import type {
  DriftChange,
  GateVerdict,
  InferredSchema,
  InferredType,
  JsonObject,
  JsonValue,
  ReplayRule,
  StateMachineStage,
} from "./types";
import { formatTypeSignature } from "./schemaInfer";

function normalizeTypes(t: InferredType | InferredType[]): InferredType[] {
  return Array.isArray(t) ? t : [t];
}

function samplePreview(val: JsonValue | undefined): string | undefined {
  if (val === undefined) return undefined;
  if (val === null) return "null";
  if (typeof val === "string") return val.length > 36 ? `"${val.slice(0, 33)}..."` : `"${val}"`;
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  if (Array.isArray(val)) return `Array(${val.length})`;
  return `Object(${Object.keys(val).length} keys)`;
}

function joinPath(base: string, key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? `${base}.${key}` : `${base}["${key}"]`;
}

function tokenizeKey(k: string): string[] {
  return k
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function keySimilarity(a: string, b: string): number {
  const ta = new Set(tokenizeKey(a));
  const tb = new Set(tokenizeKey(b));
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const t of ta) {
    if (tb.has(t)) shared += 1;
  }
  return shared / Math.max(ta.size, tb.size);
}

export interface DiffAnalysisResult {
  changes: DriftChange[];
  breakingCount: number;
  warningCount: number;
  safeAdditiveCount: number;
  severityScore: number;
  gateVerdict: GateVerdict;
  stateMachine: StateMachineStage[];
  suggestedRules: ReplayRule[];
}

export function computeContractDiff(
  baselineSchema: InferredSchema,
  observedSchema: InferredSchema,
  maskedBaseline: JsonValue,
  maskedObserved: JsonValue,
  piiRedactedCount: number,
  piiUnmaskedCount = 0
): DiffAnalysisResult {
  const changes: DriftChange[] = [];
  const suggestedRules: ReplayRule[] = [];
  let seq = 0;

  function nextId(prefix: string): string {
    seq += 1;
    return `${prefix}-${seq}`;
  }

  function walk(
    bSchema: InferredSchema,
    oSchema: InferredSchema,
    bVal: JsonValue | undefined,
    oVal: JsonValue | undefined,
    path: string
  ): void {
    const bTypes = normalizeTypes(bSchema.type);
    const oTypes = normalizeTypes(oSchema.type);
    const bSig = formatTypeSignature(bSchema);
    const oSig = formatTypeSignature(oSchema);

    // 1. Nullability regression: non-null baseline turned null
    if (!bTypes.includes("null") && oTypes.includes("null") && oTypes.length === 1) {
      const rule: ReplayRule = {
        id: nextId("rule"),
        enabled: true,
        op: "default_if_null_or_missing",
        targetPath: path,
        fallbackValue: bVal ?? (bTypes.includes("string") ? "" : bTypes.includes("boolean") ? false : 0),
        rationale: `Restore non-null baseline fallback at ${path} when upstream emits null`,
      };
      suggestedRules.push(rule);
      changes.push({
        id: nextId("drift"),
        path,
        kind: "BREAKING_NULLABILITY",
        severity: "BREAKING",
        baselineType: bSig,
        observedType: oSig,
        baselineSample: samplePreview(bVal),
        observedSample: samplePreview(oVal),
        summary: `Non-nullable ${bSig} regressed to null`,
        impact: "Client destructuring or strict deserializers will throw TypeError / NullPointerException.",
        suggestedRule: rule,
      });
      return;
    }

    // 2. Structural or primitive type change
    const bCore = bTypes.filter((t) => t !== "null");
    const oCore = oTypes.filter((t) => t !== "null");
    const exactMatch =
      bCore.length === oCore.length && bCore.every((t) => oCore.includes(t));
    // integer -> number is a narrowing/widening alert if precision changed (e.g. cents int -> decimal float)
    const numericFloatShift =
      bCore.length === 1 &&
      bCore[0] === "integer" &&
      oCore.length === 1 &&
      oCore[0] === "number";

    if (!exactMatch) {
      let rule: ReplayRule | undefined;

      if (numericFloatShift) {
        const looksLikeCentsToDollars =
          typeof bVal === "number" &&
          typeof oVal === "number" &&
          Math.abs(oVal * 100 - bVal) < 2;
        rule = {
          id: nextId("rule"),
          enabled: true,
          op: looksLikeCentsToDollars ? "scale_multiply_100" : "coerce_integer",
          targetPath: path,
          rationale: looksLikeCentsToDollars
            ? `Convert decimal currency amount back to integer minor units (x100) at ${path}`
            : `Coerce floating number to expected integer at ${path}`,
        };
      } else if (bCore.includes("integer") && oCore.includes("string")) {
        rule = {
          id: nextId("rule"),
          enabled: true,
          op: "coerce_integer",
          targetPath: path,
          rationale: `Parse stringified integer back to integer at ${path}`,
        };
      } else if (bCore.includes("number") && oCore.includes("string")) {
        rule = {
          id: nextId("rule"),
          enabled: true,
          op: "coerce_number",
          targetPath: path,
          rationale: `Parse numeric string back to JSON number at ${path}`,
        };
      } else if (bCore.includes("string") && (oCore.includes("number") || oCore.includes("integer") || oCore.includes("boolean"))) {
        rule = {
          id: nextId("rule"),
          enabled: true,
          op: "coerce_string",
          targetPath: path,
          rationale: `Stringify primitive value to satisfy string contract at ${path}`,
        };
      } else if (bCore.includes("boolean") && oCore.includes("string")) {
        rule = {
          id: nextId("rule"),
          enabled: true,
          op: "coerce_boolean",
          targetPath: path,
          rationale: `Coerce boolean-like string back to strict boolean at ${path}`,
        };
      } else if (bCore.includes("array") && !oCore.includes("array")) {
        rule = {
          id: nextId("rule"),
          enabled: true,
          op: "wrap_in_array",
          targetPath: path,
          rationale: `Wrap scalar/object payload inside single-element array at ${path}`,
        };
      } else if (!bCore.includes("array") && oCore.includes("array")) {
        rule = {
          id: nextId("rule"),
          enabled: true,
          op: "unwrap_first_item",
          targetPath: path,
          rationale: `Unwrap first element from unexpected array wrapper at ${path}`,
        };
      }

      if (rule) suggestedRules.push(rule);

      changes.push({
        id: nextId("drift"),
        path,
        kind: bCore.includes("array") || oCore.includes("array")
          ? "BREAKING_ARRAY_DRIFT"
          : "BREAKING_TYPE_CHANGED",
        severity: "BREAKING",
        baselineType: bSig,
        observedType: oSig,
        baselineSample: samplePreview(bVal),
        observedSample: samplePreview(oVal),
        summary: numericFloatShift
          ? `Integer precision shifted to float (${samplePreview(bVal)} -> ${samplePreview(oVal)})`
          : `Incompatible type change from ${bSig} to ${oSig}`,
        impact: numericFloatShift
          ? "Financial or counter arithmetic expecting minor-unit integers will suffer rounding bugs or 100x miscalculation."
          : "Strict schema validation (Zod, Pydantic, GraphQL, OpenAPI) rejects the payload immediately.",
        suggestedRule: rule,
      });
      return;
    }

    // 3. String format drift (e.g., date-time -> raw string or iso-currency -> lowercase)
    if (bSchema.format && bSchema.format !== oSchema.format) {
      const rule: ReplayRule | undefined =
        typeof bVal === "string"
          ? {
              id: nextId("rule"),
              enabled: true,
              op: "default_if_null_or_missing",
              targetPath: path,
              fallbackValue: bVal,
              rationale: `Normalize invalid ${bSchema.format} format at ${path} during replay`,
            }
          : undefined;
      if (rule) suggestedRules.push(rule);
      changes.push({
        id: nextId("drift"),
        path,
        kind: "BREAKING_FORMAT_DRIFT",
        severity: "BREAKING",
        baselineType: bSig,
        observedType: oSig,
        baselineSample: samplePreview(bVal),
        observedSample: samplePreview(oVal),
        summary: `Format contract broken: expected ${bSchema.format}, observed ${oSchema.format ?? "plain string"}`,
        impact: "Date parsers, UUID lookups, or ISO currency tables will fail validation.",
        suggestedRule: rule,
      });
      return;
    }

    // 4. Object property diff with rename detection
    if (bSchema.properties && oSchema.properties) {
      const bKeys = Object.keys(bSchema.properties);
      const oKeys = Object.keys(oSchema.properties);
      const removed = bKeys.filter((k) => !(k in oSchema.properties!));
      const added = oKeys.filter((k) => !(k in bSchema.properties!));
      const matchedAdded = new Set<string>();

      const bObj = (bVal && typeof bVal === "object" && !Array.isArray(bVal) ? bVal : {}) as JsonObject;
      const oObj = (oVal && typeof oVal === "object" && !Array.isArray(oVal) ? oVal : {}) as JsonObject;

      for (const rk of removed) {
        const targetPath = joinPath(path, rk);
        // Check if an added key is likely a rename
        let bestAdd: string | null = null;
        let bestScore = 0;
        for (const ak of added) {
          if (matchedAdded.has(ak)) continue;
          const score = keySimilarity(rk, ak);
          if (score > bestScore && score >= 0.34) {
            bestScore = score;
            bestAdd = ak;
          }
        }

        let rule: ReplayRule;
        if (bestAdd) {
          matchedAdded.add(bestAdd);
          const sourcePath = joinPath(path, bestAdd);
          const bSampleVal = bObj[rk];
          const oSampleVal = oObj[bestAdd];
          const bPropSchema = bSchema.properties[rk];
          const oPropSchema = oSchema.properties[bestAdd];
          rule = {
            id: nextId("rule"),
            enabled: true,
            op: "rename_key",
            targetPath,
            sourcePath,
            rationale: `Map renamed upstream key "${bestAdd}" back to expected contract key "${rk}"`,
          };
          suggestedRules.push(rule);

          // If the renamed field ALSO shifted numeric scale (e.g. amount_cents -> amount_decimal)
          if (
            bPropSchema.type === "integer" &&
            oPropSchema.type === "number" &&
            typeof bSampleVal === "number" &&
            typeof oSampleVal === "number" &&
            Math.abs(oSampleVal * 100 - bSampleVal) < 2
          ) {
            suggestedRules.push({
              id: nextId("rule"),
              enabled: true,
              op: "scale_multiply_100",
              targetPath,
              rationale: `Scale renamed decimal "${bestAdd}" back to integer minor units for "${rk}"`,
            });
          } else if (bPropSchema.type === "integer" && oPropSchema.type === "string") {
            suggestedRules.push({
              id: nextId("rule"),
              enabled: true,
              op: "coerce_integer",
              targetPath,
              rationale: `Coerce string value copied from "${bestAdd}" to integer for "${rk}"`,
            });
          }

          changes.push({
            id: nextId("drift"),
            path: targetPath,
            kind: "BREAKING_REMOVED",
            severity: "BREAKING",
            baselineType: formatTypeSignature(bPropSchema),
            observedType: `renamed -> ${bestAdd} (${formatTypeSignature(oPropSchema)})`,
            baselineSample: samplePreview(bSampleVal),
            observedSample: samplePreview(oSampleVal),
            summary: `Required key "${rk}" removed (likely renamed to "${bestAdd}")`,
            impact: "Consumers reading the legacy field receive undefined while new field goes ignored.",
            suggestedRule: rule,
          });
        } else {
          rule = {
            id: nextId("rule"),
            enabled: true,
            op: "default_if_null_or_missing",
            targetPath,
            fallbackValue: bObj[rk] ?? null,
            rationale: `Inject baseline default value for missing required key "${rk}"`,
          };
          suggestedRules.push(rule);
          changes.push({
            id: nextId("drift"),
            path: targetPath,
            kind: "BREAKING_REMOVED",
            severity: "BREAKING",
            baselineType: formatTypeSignature(bSchema.properties[rk]),
            observedType: "absent",
            baselineSample: samplePreview(bObj[rk]),
            observedSample: undefined,
            summary: `Required property "${rk}" disappeared from payload`,
            impact: "Downstream serializers and frontend views referencing this property will break.",
            suggestedRule: rule,
          });
        }
      }

      for (const ak of added) {
        const addedPath = joinPath(path, ak);
        changes.push({
          id: nextId("drift"),
          path: addedPath,
          kind: "SAFE_ADDITIVE",
          severity: "SAFE",
          baselineType: "absent",
          observedType: formatTypeSignature(oSchema.properties[ak]),
          baselineSample: undefined,
          observedSample: samplePreview(oObj[ak]),
          summary: matchedAdded.has(ak)
            ? `New property "${ak}" introduced as rename candidate`
            : `Backward-compatible additive field "${ak}" detected`,
          impact: "Safe for tolerant readers; verify strict additionalProperties:false schemas.",
        });
      }

      for (const key of bKeys) {
        if (key in oSchema.properties) {
          walk(
            bSchema.properties[key],
            oSchema.properties[key],
            bObj[key],
            oObj[key],
            joinPath(path, key)
          );
        }
      }
      return;
    }

    // 5. Array item schema diff
    if (bSchema.items && oSchema.items) {
      const bFirst = Array.isArray(bVal) ? bVal[0] : undefined;
      const oFirst = Array.isArray(oVal) ? oVal[0] : undefined;
      walk(bSchema.items, oSchema.items, bFirst, oFirst, `${path}[*]`);
      return;
    }

    // 6. Enum / constant value drift warning on status/version/currency-like keys
    if (
      typeof bVal === "string" &&
      typeof oVal === "string" &&
      bVal !== oVal &&
      /(?:status|state|version|currency|mode|tier|role|kind|type|plan)$/i.test(path)
    ) {
      changes.push({
        id: nextId("drift"),
        path,
        kind: "WARN_ENUM_OR_RANGE",
        severity: "WARNING",
        baselineType: `${bSig} ("${bVal}")`,
        observedType: `${oSig} ("${oVal}")`,
        baselineSample: `"${bVal}"`,
        observedSample: `"${oVal}"`,
        summary: `Enum-like discriminator value shifted from "${bVal}" to "${oVal}"`,
        impact: "Switch statements or union literals without a default branch may drop this event.",
      });
    }
  }

  walk(baselineSchema, observedSchema, maskedBaseline, maskedObserved, "$");

  const breakingCount = changes.filter((c) => c.severity === "BREAKING").length;
  const warningCount = changes.filter((c) => c.severity === "WARNING").length;
  const safeAdditiveCount = changes.filter((c) => c.severity === "SAFE").length;

  const rawScore = breakingCount * 24 + warningCount * 9 + safeAdditiveCount * 2;
  const severityScore = Math.min(100, rawScore);
  const gateVerdict: GateVerdict =
    breakingCount > 0 ? "BLOCK_CI" : warningCount > 0 ? "WARN" : "PASS";

  const stateMachine: StateMachineStage[] = [
    {
      id: "capture",
      label: "Contract Captured",
      sublabel: "Draft 2020-12 Inferred",
      status: "done",
      metric: `${Object.keys(baselineSchema.properties ?? {}).length} root fields`,
    },
    {
      id: "pii",
      label: piiUnmaskedCount > 0 ? "PII Scrubbing Paused" : "Zero-Knowledge Scrub",
      sublabel: piiUnmaskedCount > 0 ? "Export Locked" : "In-Browser WebWorker",
      status: piiUnmaskedCount > 0 ? "alert" : "pass",
      metric:
        piiUnmaskedCount > 0
          ? `${piiUnmaskedCount} exposed (locked)`
          : `${piiRedactedCount} PII redacted`,
    },
    {
      id: "ast",
      label: "AST State Diff",
      sublabel: "Recursive Path Audit",
      status: breakingCount > 0 ? "alert" : warningCount > 0 ? "warn" : "pass",
      metric: `${breakingCount} breaking / ${warningCount} warn`,
    },
    {
      id: "gate",
      label: gateVerdict === "BLOCK_CI" ? "CI Gate Blocked" : gateVerdict === "WARN" ? "Review Required" : "Contract Healthy",
      sublabel: `Severity ${severityScore}/100`,
      status: breakingCount > 0 ? "alert" : warningCount > 0 ? "warn" : "pass",
      metric: gateVerdict,
    },
    {
      id: "suite",
      label: "Regression & Replay",
      sublabel: "5 Artifacts + Adapter",
      status: "done",
      metric: `${suggestedRules.length} fix rules`,
    },
  ];

  return {
    changes,
    breakingCount,
    warningCount,
    safeAdditiveCount,
    severityScore,
    gateVerdict,
    stateMachine,
    suggestedRules,
  };
}
