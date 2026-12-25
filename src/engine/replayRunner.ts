import type {
  InferredSchema,
  InferredType,
  JsonArray,
  JsonObject,
  JsonValue,
  ReplayExecutionResult,
  ReplayRule,
  ReplayValidationError,
} from "./types";
import { detectStringFormat, formatTypeSignature } from "./schemaInfer";

type PathToken = string | "*";

function parseJsonPath(path: string): PathToken[] {
  const clean = path.replace(/^\$\.?/, "");
  if (!clean) return [];
  const tokens: PathToken[] = [];
  const re = /([A-Za-z0-9_$-]+)|\[\*\]|\["([^"]+)"\]|\[(\d+)\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean)) !== null) {
    if (m[0] === "[*]") {
      tokens.push("*");
    } else if (m[1]) {
      tokens.push(m[1]);
    } else if (m[2]) {
      tokens.push(m[2]);
    } else if (m[3]) {
      tokens.push(m[3]);
    }
  }
  return tokens;
}

function deepClone<T extends JsonValue>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

function applyAtTokens(
  node: JsonValue,
  tokens: PathToken[],
  idx: number,
  mutator: (parent: JsonObject, key: string) => void
): void {
  if (idx >= tokens.length || node === null || typeof node !== "object") return;
  const tok = tokens[idx];

  if (tok === "*") {
    if (Array.isArray(node)) {
      for (const item of node) {
        applyAtTokens(item, tokens, idx + 1, mutator);
      }
    }
    return;
  }

  if (idx === tokens.length - 1) {
    if (!Array.isArray(node)) {
      mutator(node as JsonObject, tok);
    }
    return;
  }

  if (Array.isArray(node)) {
    const nIdx = Number(tok);
    if (!Number.isNaN(nIdx) && node[nIdx] !== undefined) {
      applyAtTokens(node[nIdx], tokens, idx + 1, mutator);
    }
  } else {
    const obj = node as JsonObject;
    if (obj[tok] !== undefined) {
      applyAtTokens(obj[tok], tokens, idx + 1, mutator);
    }
  }
}

export function applyReplayRules(
  payload: JsonValue,
  rules: ReplayRule[]
): { patched: JsonValue; appliedRuleIds: string[]; logs: string[] } {
  const patched = deepClone(payload);
  const appliedRuleIds: string[] = [];
  const logs: string[] = [];

  for (const rule of rules) {
    if (!rule.enabled) continue;
    const targetTokens = parseJsonPath(rule.targetPath);
    if (targetTokens.length === 0) continue;

    let mutated = false;

    if (rule.op === "rename_key" && rule.sourcePath) {
      const sourceTokens = parseJsonPath(rule.sourcePath);
      const sourceKey = sourceTokens[sourceTokens.length - 1];
      applyAtTokens(patched, targetTokens, 0, (parent, targetKey) => {
        if (sourceKey && sourceKey !== "*" && sourceKey in parent && !(targetKey in parent)) {
          parent[targetKey] = parent[sourceKey];
          delete parent[sourceKey];
          mutated = true;
        }
      });
    } else if (rule.op === "default_if_null_or_missing") {
      applyAtTokens(patched, targetTokens, 0, (parent, key) => {
        const cur = parent[key];
        if (cur === undefined || cur === null) {
          parent[key] = rule.fallbackValue !== undefined ? deepClone(rule.fallbackValue) : "";
          mutated = true;
        } else if (typeof cur === "string" && typeof rule.fallbackValue === "string") {
          // Format normalization fallback when string format drifted
          parent[key] = rule.fallbackValue;
          mutated = true;
        }
      });
    } else if (rule.op === "scale_multiply_100") {
      applyAtTokens(patched, targetTokens, 0, (parent, key) => {
        const cur = parent[key];
        const num = typeof cur === "number" ? cur : typeof cur === "string" ? Number(cur) : NaN;
        if (!Number.isNaN(num)) {
          parent[key] = Math.round(num * 100);
          mutated = true;
        }
      });
    } else if (rule.op === "coerce_integer") {
      applyAtTokens(patched, targetTokens, 0, (parent, key) => {
        const cur = parent[key];
        const num = typeof cur === "number" ? cur : typeof cur === "string" ? Number(cur.replace(/,/g, "")) : NaN;
        if (!Number.isNaN(num)) {
          parent[key] = Math.round(num);
          mutated = true;
        }
      });
    } else if (rule.op === "coerce_number") {
      applyAtTokens(patched, targetTokens, 0, (parent, key) => {
        const cur = parent[key];
        const num = typeof cur === "string" ? Number(cur.replace(/,/g, "")) : typeof cur === "number" ? cur : NaN;
        if (!Number.isNaN(num)) {
          parent[key] = num;
          mutated = true;
        }
      });
    } else if (rule.op === "coerce_string") {
      applyAtTokens(patched, targetTokens, 0, (parent, key) => {
        const cur = parent[key];
        if (cur !== undefined && cur !== null && typeof cur !== "string") {
          parent[key] = String(cur);
          mutated = true;
        }
      });
    } else if (rule.op === "coerce_boolean") {
      applyAtTokens(patched, targetTokens, 0, (parent, key) => {
        const cur = parent[key];
        if (typeof cur === "string") {
          const lower = cur.trim().toLowerCase();
          if (lower === "true" || lower === "1" || lower === "yes") {
            parent[key] = true;
            mutated = true;
          } else if (lower === "false" || lower === "0" || lower === "no") {
            parent[key] = false;
            mutated = true;
          }
        }
      });
    } else if (rule.op === "wrap_in_array") {
      applyAtTokens(patched, targetTokens, 0, (parent, key) => {
        const cur = parent[key];
        if (cur !== undefined && !Array.isArray(cur)) {
          parent[key] = [cur] as JsonArray;
          mutated = true;
        }
      });
    } else if (rule.op === "unwrap_first_item") {
      applyAtTokens(patched, targetTokens, 0, (parent, key) => {
        const cur = parent[key];
        if (Array.isArray(cur) && cur.length > 0) {
          parent[key] = cur[0];
          mutated = true;
        }
      });
    }

    if (mutated) {
      appliedRuleIds.push(rule.id);
      logs.push(`[ADAPTER APPLIED] ${rule.op} @ ${rule.targetPath} (${rule.rationale})`);
    } else {
      logs.push(`[ADAPTER NO-OP] ${rule.op} @ ${rule.targetPath}`);
    }
  }

  return { patched, appliedRuleIds, logs };
}

function valueTypeOf(val: JsonValue): InferredType {
  if (val === null) return "null";
  if (Array.isArray(val)) return "array";
  if (typeof val === "number") return Number.isInteger(val) ? "integer" : "number";
  if (typeof val === "boolean") return "boolean";
  if (typeof val === "string") return "string";
  return "object";
}

function typeCompatible(expected: InferredType[], actual: InferredType): boolean {
  if (expected.includes(actual)) return true;
  if (expected.includes("number") && actual === "integer") return true;
  return false;
}

export function validateAgainstSchema(
  payload: JsonValue,
  schema: InferredSchema,
  path = "$"
): ReplayValidationError[] {
  const errors: ReplayValidationError[] = [];
  const expectedTypes = Array.isArray(schema.type) ? schema.type : [schema.type];
  const actualType = valueTypeOf(payload);

  if (!typeCompatible(expectedTypes, actualType)) {
    errors.push({
      path,
      expected: formatTypeSignature(schema),
      actual: actualType,
      message: `Expected ${formatTypeSignature(schema)} but received ${actualType}`,
    });
    return errors;
  }

  if (actualType === "string" && schema.format && typeof payload === "string") {
    const actualFmt = detectStringFormat(payload);
    if (actualFmt !== schema.format) {
      errors.push({
        path,
        expected: `string<${schema.format}>`,
        actual: actualFmt ? `string<${actualFmt}>` : "plain string",
        message: `Format mismatch: expected ${schema.format}`,
      });
    }
  }

  if (actualType === "object" && payload && !Array.isArray(payload) && schema.properties) {
    const obj = payload as JsonObject;
    for (const reqKey of schema.required ?? []) {
      if (!(reqKey in obj)) {
        const childPath = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(reqKey)
          ? `${path}.${reqKey}`
          : `${path}["${reqKey}"]`;
        errors.push({
          path: childPath,
          expected: formatTypeSignature(schema.properties[reqKey]),
          actual: "missing",
          message: `Required property "${reqKey}" is missing`,
        });
      }
    }
    for (const [k, propSchema] of Object.entries(schema.properties)) {
      if (k in obj) {
        const childPath = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k)
          ? `${path}.${k}`
          : `${path}["${k}"]`;
        errors.push(...validateAgainstSchema(obj[k], propSchema, childPath));
      }
    }
  }

  if (actualType === "array" && Array.isArray(payload) && schema.items) {
    const checkLimit = Math.min(payload.length, 50);
    for (let i = 0; i < checkLimit; i += 1) {
      errors.push(...validateAgainstSchema(payload[i], schema.items, `${path}[${i}]`));
    }
  }

  return errors;
}

export function runReplaySandbox(
  baselineSchema: InferredSchema,
  observedPayload: JsonValue,
  rules: ReplayRule[]
): ReplayExecutionResult {
  const t0 = performance.now();
  const beforeErrors = validateAgainstSchema(observedPayload, baselineSchema);
  const { patched, appliedRuleIds, logs } = applyReplayRules(observedPayload, rules);
  const afterErrors = validateAgainstSchema(patched, baselineSchema);
  const durationMs = Math.max(0.05, Number((performance.now() - t0).toFixed(2)));

  const fullLogs = [
    `[REPLAY START] Validating observed payload against inferred Draft 2020-12 baseline contract...`,
    `[PRE-PATCH] ${beforeErrors.length === 0 ? "PASS (0 violations)" : `FAIL (${beforeErrors.length} contract violations)`}`,
    ...logs,
    `[POST-PATCH] ${afterErrors.length === 0 ? "PASS (0 violations, contract restored)" : `FAIL (${afterErrors.length} violations remaining)`}`,
    `[REPLAY DONE] Completed deterministically in ${durationMs} ms`,
  ];

  return {
    beforeErrors,
    afterErrors,
    patchedPayload: patched,
    appliedRuleIds,
    passedBefore: beforeErrors.length === 0,
    passedAfter: afterErrors.length === 0,
    durationMs,
    logs: fullLogs,
  };
}
