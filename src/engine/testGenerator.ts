import type {
  DriftChange,
  GeneratedFiles,
  HttpMethod,
  InferredSchema,
  JsonValue,
  PiiDetection,
  ReplayRule,
  StringFormat,
} from "./types";
import { findUnmaskedPii, scrubPayloadPii } from "./piiScrubber";
import { inferJsonSchema } from "./schemaInfer";

function toIdentifier(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (!cleaned) return "ContractPayload";
  return /^\d/.test(cleaned) ? `Contract_${cleaned}` : cleaned;
}

function toPascal(raw: string): string {
  return toIdentifier(raw)
    .split("_")
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1).toLowerCase())
    .join("");
}

const FORMAT_PY_REGEX: Record<StringFormat, string> = {
  "date-time": String.raw`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$`,
  date: String.raw`^\d{4}-\d{2}-\d{2}$`,
  uuid: String.raw`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$`,
  email: String.raw`^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$`,
  uri: String.raw`^https?://[^\s/$.?#].[^\s]*$`,
  ipv4: String.raw`^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$`,
  "iso-currency": String.raw`^(?:USD|EUR|GBP|JPY|KRW|CAD|AUD|CHF|SGD|HKD|CNY|INR|BRL|MXN)$`,
};

function schemaToZod(schema: InferredSchema, indent = 2): string {
  const pad = " ".repeat(indent);
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const isNullable = types.includes("null") || Boolean(schema.nullable);
  const nonNull = types.filter((t) => t !== "null");

  const wrapNullable = (expr: string) => (isNullable ? `${expr}.nullable()` : expr);

  if (nonNull.length === 0) return "z.null()";
  if (nonNull.length > 1) {
    const unionParts = nonNull.map((t) => schemaToZod({ ...schema, type: t, nullable: false }, indent));
    return wrapNullable(`z.union([${unionParts.join(", ")}])`);
  }

  const single = nonNull[0];
  switch (single) {
    case "string": {
      let expr = "z.string()";
      if (schema.format === "email") expr += ".email()";
      else if (schema.format === "uuid") expr += ".uuid()";
      else if (schema.format === "uri") expr += ".url()";
      else if (schema.format === "date-time") expr += ".datetime()";
      else if (schema.format === "date") expr += ".regex(/^\\d{4}-\\d{2}-\\d{2}$/)";
      else if (schema.format === "ipv4") {
        expr += ".regex(/^(?:(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)$/)";
      } else if (schema.format === "iso-currency") {
        expr += ".regex(/^(?:USD|EUR|GBP|JPY|KRW|CAD|AUD|CHF|SGD|HKD|CNY|INR|BRL|MXN)$/)";
      }
      return wrapNullable(expr);
    }
    case "integer":
      return wrapNullable("z.number().int()");
    case "number":
      return wrapNullable("z.number()");
    case "boolean":
      return wrapNullable("z.boolean()");
    case "array": {
      const inner = schema.items ? schemaToZod(schema.items, indent + 2) : "z.unknown()";
      return wrapNullable(`z.array(${inner})`);
    }
    case "object": {
      const props = schema.properties ?? {};
      const req = new Set(schema.required ?? []);
      const lines = Object.entries(props).map(([k, v]) => {
        const keyStr = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) ? k : JSON.stringify(k);
        const child = schemaToZod(v, indent + 2);
        const finalChild = req.has(k) ? child : `${child}.optional()`;
        return `${pad}  ${keyStr}: ${finalChild},`;
      });
      if (lines.length === 0) return wrapNullable("z.record(z.unknown())");
      return wrapNullable(`z.object({\n${lines.join("\n")}\n${pad}})`);
    }
    default:
      return "z.unknown()";
  }
}

function schemaToPydanticModels(
  rootName: string,
  schema: InferredSchema
): { models: string[]; rootClass: string } {
  const models: string[] = [];

  function pyType(s: InferredSchema, hint: string): string {
    const types = Array.isArray(s.type) ? s.type : [s.type];
    const nullable = types.includes("null") || Boolean(s.nullable);
    const nonNull = types.filter((t) => t !== "null");

    const mapSingle = (t: string): string => {
      if (t === "string") {
        if (s.format && FORMAT_PY_REGEX[s.format]) {
          return `Annotated[str, StringConstraints(pattern=r"${FORMAT_PY_REGEX[s.format]}")]`;
        }
        return "str";
      }
      if (t === "integer") return "int";
      if (t === "number") return "float";
      if (t === "boolean") return "bool";
      if (t === "array") {
        const itemType = s.items ? pyType(s.items, `${hint}Item`) : "Any";
        return `list[${itemType}]`;
      }
      if (t === "object" && s.properties && Object.keys(s.properties).length > 0) {
        const clsName = toPascal(hint);
        emitClass(clsName, s);
        return clsName;
      }
      return "dict[str, Any]";
    };

    if (nonNull.length === 0) return "None";
    const core = nonNull.length === 1 ? mapSingle(nonNull[0]) : nonNull.map(mapSingle).join(" | ");
    return nullable ? `${core} | None` : core;
  }

  const emitted = new Set<string>();
  function emitClass(clsName: string, s: InferredSchema): void {
    if (emitted.has(clsName)) return;
    emitted.add(clsName);
    const props = s.properties ?? {};
    const req = new Set(s.required ?? []);
    const fieldLines: string[] = [];
    for (const [k, v] of Object.entries(props)) {
      const safeName = k.replace(/[^A-Za-z0-9_]/g, "_");
      const typeExpr = pyType(v, `${clsName}_${safeName}`);
      if (safeName !== k) {
        fieldLines.push(
          req.has(k)
            ? `    ${safeName}: ${typeExpr} = Field(alias=${JSON.stringify(k)})`
            : `    ${safeName}: ${typeExpr} | None = Field(default=None, alias=${JSON.stringify(k)})`
        );
      } else {
        fieldLines.push(
          req.has(k)
            ? `    ${safeName}: ${typeExpr}`
            : `    ${safeName}: ${typeExpr} | None = None`
        );
      }
    }
    if (fieldLines.length === 0) fieldLines.push("    pass");
    models.push(
      `class ${clsName}(BaseModel):\n    model_config = ConfigDict(strict=True, populate_by_name=True)\n${fieldLines.join("\n")}`
    );
  }

  const rootClass = toPascal(rootName) || "ContractPayload";
  emitClass(rootClass, schema);
  return { models, rootClass };
}

function escapePythonTripleQuote(raw: string): string {
  return raw.replace(/\\/g, "\\\\").replace(/'''/g, "\\'\\'\\'");
}

export function generateContractArtifacts(params: {
  title: string;
  endpointSignature: string;
  httpMethod: HttpMethod;
  baselineSchema: InferredSchema;
  maskedBaseline: JsonValue;
  maskedObserved: JsonValue;
  changes: DriftChange[];
  piiDetections: PiiDetection[];
  piiRedactedCount?: number;
  piiUnmaskedCount?: number;
  piiVerified?: boolean;
  exportLocked?: boolean;
  rules: ReplayRule[];
  severityScore: number;
  gateVerdict: string;
}): GeneratedFiles {
  const {
    title,
    endpointSignature,
    httpMethod,
    baselineSchema,
    maskedBaseline,
    maskedObserved,
    changes,
    piiDetections,
    rules,
    severityScore,
    gateVerdict,
  } = params;

  const unmaskedBaselineHits = findUnmaskedPii(maskedBaseline);
  const unmaskedObservedHits = findUnmaskedPii(maskedObserved);
  const detectedUnmaskedInPayloads =
    unmaskedBaselineHits.length + unmaskedObservedHits.length;

  const piiRedactedCount =
    params.piiRedactedCount ?? piiDetections.filter((d) => d.redacted).length;
  const piiUnmaskedCount = Math.max(
    params.piiUnmaskedCount ?? piiDetections.filter((d) => !d.redacted).length,
    detectedUnmaskedInPayloads
  );
  const exportLocked =
    params.exportLocked ?? (piiUnmaskedCount > 0 || detectedUnmaskedInPayloads > 0);
  const piiVerified = (params.piiVerified ?? true) && !exportLocked;

  // Defense-in-depth: never emit plaintext PII into generated code/schema artifacts even while locked.
  const safeBaseline = exportLocked
    ? scrubPayloadPii(maskedBaseline, "baseline", "format-preserving", true).masked
    : maskedBaseline;
  const safeObserved = exportLocked
    ? scrubPayloadPii(maskedObserved, "observed", "format-preserving", true).masked
    : maskedObserved;
  const safeBaselineSchema = exportLocked
    ? inferJsonSchema(safeBaseline, baselineSchema.title ?? `${title} Baseline`)
    : baselineSchema;

  const piiStatusBanner = piiVerified
    ? `PII Redacted: ${piiRedactedCount} fields`
    : `PII Scrubbing Paused — Export Locked (${piiUnmaskedCount} unmasked fields detected; preview fixtures auto-redacted)`;

  const breaking = changes.filter((c) => c.severity === "BREAKING");
  const zodExpr = schemaToZod(safeBaselineSchema, 0);
  const enabledRules = rules.filter((r) => r.enabled);
  const endpointPath = endpointSignature.startsWith("/")
    ? endpointSignature
    : `/${endpointSignature}`;

  const vitest = `import { describe, expect, it } from "vitest";
import { z } from "zod";

/**
 * Deterministic Contract Regression Suite
 * Generated by ContractDrift Studio (Zero-Knowledge WebWorker Engine)
 * Endpoint: ${httpMethod} ${endpointSignature}
 * Gate Verdict: ${gateVerdict} (Severity ${severityScore}/100, ${breaking.length} breaking drifts)
 * Zero-Knowledge Guard: ${piiStatusBanner}
 */

export const BaselineContractSchema = ${zodExpr};

const maskedBaselineFixture = ${JSON.stringify(safeBaseline, null, 2)} as const;

const maskedObservedIncident = ${JSON.stringify(safeObserved, null, 2)} as const;

describe(${JSON.stringify(`${title} (${httpMethod} ${endpointSignature})`)}, () => {
  it("accepts the verified baseline contract fixture", () => {
    const parsed = BaselineContractSchema.safeParse(maskedBaselineFixture);
    expect(parsed.success).toBe(true);
  });

  it("blocks the captured production drift payload until fixed (${breaking.length} breaking changes)", () => {
    const parsed = BaselineContractSchema.safeParse(maskedObservedIncident);
    expect(parsed.success).toBe(${breaking.length === 0 ? "true" : "false"});
${
  breaking.length > 0
    ? `    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => "$." + i.path.join("."));
      expect(issues.length).toBeGreaterThan(0);
    }`
    : ""
}
  });
});
`;

  const { models, rootClass } = schemaToPydanticModels(title, safeBaselineSchema);
  const baselineJsonPy = escapePythonTripleQuote(JSON.stringify(safeBaseline, null, 2));
  const observedJsonPy = escapePythonTripleQuote(JSON.stringify(safeObserved, null, 2));

  const pytest = `"""Deterministic Contract Regression Suite (Pytest + Pydantic v2)
Generated by ContractDrift Studio
Endpoint: ${httpMethod} ${endpointSignature}
Gate Verdict: ${gateVerdict} (Severity ${severityScore}/100)
Zero-Knowledge Guard: ${piiStatusBanner}
"""
from __future__ import annotations

import json
from typing import Annotated, Any
import pytest
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError

${models.join("\n\n")}

BASELINE_FIXTURE = json.loads('''${baselineJsonPy}''')
OBSERVED_INCIDENT = json.loads('''${observedJsonPy}''')


def test_baseline_contract_validates() -> None:
    model = ${rootClass}.model_validate(BASELINE_FIXTURE)
    assert model is not None


def test_observed_drift_is_caught_in_ci() -> None:
${
  breaking.length > 0
    ? `    with pytest.raises(ValidationError) as exc_info:
        ${rootClass}.model_validate(OBSERVED_INCIDENT)
    assert len(exc_info.value.errors()) >= 1`
    : `    model = ${rootClass}.model_validate(OBSERVED_INCIDENT)
    assert model is not None`
}
`;

  const playwright = `import { expect, test } from "@playwright/test";

/**
 * Playwright API & Network Intercept Contract Guard
 * Endpoint: ${httpMethod} ${endpointSignature}
 * Zero-Knowledge Guard: ${piiStatusBanner}
 * Replays the masked incident payload through page.route() and verifies both route activation and graceful UI resilience.
 */

const MASKED_OBSERVED_PAYLOAD = ${JSON.stringify(safeObserved, null, 2)};

const REQUIRED_TOP_LEVEL_KEYS = ${JSON.stringify(safeBaselineSchema.required ?? [])};

test.describe(${JSON.stringify(`${title} - Contract Guard`)}, () => {
  test("verifies live API contract against inferred Draft 2020-12 expectations", async ({ request }) => {
    const targetUrl = process.env.CONTRACT_TARGET_URL;
    test.skip(!targetUrl, "Set CONTRACT_TARGET_URL to run live contract verification");

    const response = await request.fetch(targetUrl!, {
      method: "${httpMethod === "WEBHOOK" ? "POST" : httpMethod}",
      data: ${httpMethod === "GET" ? "undefined" : "MASKED_OBSERVED_PAYLOAD"},
    });
    expect(response.ok()).toBeTruthy();
    const body = await response.json();
    for (const key of REQUIRED_TOP_LEVEL_KEYS) {
      expect(body, \`Missing required contract key: \${key}\`).toHaveProperty(key);
    }
  });

  test("intercepts browser call with masked incident fixture and verifies contract guard behavior", async ({ page }) => {
    const appUrl = process.env.APP_BASE_URL ?? "http://127.0.0.1:4173";
    let interceptedCount = 0;

    await page.route("**${endpointPath}", async (route) => {
      interceptedCount += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(MASKED_OBSERVED_PAYLOAD),
      });
    });

    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    await page.goto(appUrl, { waitUntil: "domcontentloaded" });

    // Trigger a deterministic browser fetch against the intercepted contract endpoint
    const received = await page.evaluate(async (ep) => {
      const res = await fetch(ep, { method: "${httpMethod === "GET" ? "GET" : "POST"}" });
      return { ok: res.ok, status: res.status, body: await res.json() };
    }, ${JSON.stringify(endpointPath)});

    expect(interceptedCount).toBeGreaterThan(0);
    expect(received.ok).toBe(true);
    expect(pageErrors).toEqual([]);
  });
});
`;

  const jsonSchema = JSON.stringify(safeBaselineSchema, null, 2);

  const changeRows =
    changes.length === 0
      ? "| No drift detected | Baseline and observed payloads match |"
      : changes
          .map(
            (c) =>
              `| \`${c.path}\` (${c.severity}) | ${c.summary} (${c.baselineType} -> ${c.observedType}) |`
          )
          .join("\n");

  const auditMarkdown = `# ContractDrift Studio Audit Report

| Field | Value |
| --- | --- |
| Incident Title | ${title} |
| Endpoint Signature | \`${httpMethod} ${endpointSignature}\` |
| Gate Verdict | **${gateVerdict}** |
| Drift Severity Index | ${severityScore} / 100 |
| Breaking Changes | ${breaking.length} |
| Warnings | ${changes.filter((c) => c.severity === "WARNING").length} |
| Safe Additive Fields | ${changes.filter((c) => c.severity === "SAFE").length} |
| Zero-Knowledge PII Status | ${piiStatusBanner} |

## Contract Drift Breakdown

| Path and Severity | Drift Summary |
| --- | --- |
${changeRows}

## Recommended Adapter Replay Rules (${enabledRules.length})

${
  enabledRules.length === 0
    ? "No adapter transformations required."
    : enabledRules
        .map(
          (r, i) =>
            `${i + 1}. \`${r.op}\` on \`${r.targetPath}\`${r.sourcePath ? ` from \`${r.sourcePath}\`` : ""} — ${r.rationale}`
        )
        .join("\n")
}
`;

  const replayScript = `#!/usr/bin/env node
/**
 * Standalone Local Replay Sandbox (Zero external dependencies, Node 20+)
 * Generated by ContractDrift Studio
 * Endpoint: ${httpMethod} ${endpointSignature}
 * Zero-Knowledge Guard: ${piiStatusBanner}
 * Run: node replay-sandbox.mjs
 */
const baselineSchema = ${JSON.stringify(safeBaselineSchema, null, 2)};
const observed = ${JSON.stringify(safeObserved, null, 2)};
const rules = ${JSON.stringify(enabledRules, null, 2)};

const ISO_DATETIME_RE = /^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2})$/;
const ISO_DATE_RE = /^\\d{4}-\\d{2}-\\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}$/i;
const URI_RE = /^https?:\\/\\/[^\\s/$.?#].[^\\s]*$/i;
const IPV4_RE = /^(?:(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)$/;
const ISO_CURRENCY_RE = /^(?:USD|EUR|GBP|JPY|KRW|CAD|AUD|CHF|SGD|HKD|CNY|INR|BRL|MXN)$/;

function detectStringFormat(value) {
  if (ISO_DATETIME_RE.test(value)) return "date-time";
  if (ISO_DATE_RE.test(value)) return "date";
  if (UUID_RE.test(value)) return "uuid";
  if (EMAIL_RE.test(value)) return "email";
  if (URI_RE.test(value)) return "uri";
  if (IPV4_RE.test(value)) return "ipv4";
  if (ISO_CURRENCY_RE.test(value)) return "iso-currency";
  return undefined;
}

function parseJsonPath(path) {
  const clean = String(path || "").replace(/^\\$\\.?/, "");
  if (!clean) return [];
  const tokens = [];
  const re = /([A-Za-z0-9_$-]+)|\\[\\*\\]|\\["([^"]+)"\\]|\\[(\\d+)\\]/g;
  let m;
  while ((m = re.exec(clean)) !== null) {
    if (m[0] === "[*]") tokens.push("*");
    else if (m[1]) tokens.push(m[1]);
    else if (m[2]) tokens.push(m[2]);
    else if (m[3]) tokens.push(m[3]);
  }
  return tokens;
}

function applyAtTokens(node, tokens, idx, mutator) {
  if (idx >= tokens.length || node === null || typeof node !== "object") return;
  const tok = tokens[idx];
  if (tok === "*") {
    if (Array.isArray(node)) {
      for (const item of node) applyAtTokens(item, tokens, idx + 1, mutator);
    }
    return;
  }
  if (idx === tokens.length - 1) {
    if (!Array.isArray(node)) mutator(node, tok);
    return;
  }
  if (Array.isArray(node)) {
    const nIdx = Number(tok);
    if (!Number.isNaN(nIdx) && node[nIdx] !== undefined) {
      applyAtTokens(node[nIdx], tokens, idx + 1, mutator);
    }
  } else if (node[tok] !== undefined) {
    applyAtTokens(node[tok], tokens, idx + 1, mutator);
  }
}

function applyRule(root, rule) {
  const targetTokens = parseJsonPath(rule.targetPath);
  if (targetTokens.length === 0) return false;
  let mutated = false;

  if (rule.op === "rename_key" && rule.sourcePath) {
    const sourceTokens = parseJsonPath(rule.sourcePath);
    const sourceKey = sourceTokens[sourceTokens.length - 1];
    applyAtTokens(root, targetTokens, 0, (parent, targetKey) => {
      if (sourceKey && sourceKey !== "*" && sourceKey in parent && !(targetKey in parent)) {
        parent[targetKey] = parent[sourceKey];
        delete parent[sourceKey];
        mutated = true;
      }
    });
  } else if (rule.op === "default_if_null_or_missing") {
    applyAtTokens(root, targetTokens, 0, (parent, key) => {
      const cur = parent[key];
      if (cur === undefined || cur === null) {
        parent[key] = rule.fallbackValue !== undefined ? structuredClone(rule.fallbackValue) : "";
        mutated = true;
      } else if (typeof cur === "string" && typeof rule.fallbackValue === "string") {
        parent[key] = rule.fallbackValue;
        mutated = true;
      }
    });
  } else if (rule.op === "scale_multiply_100") {
    applyAtTokens(root, targetTokens, 0, (parent, key) => {
      const cur = parent[key];
      const num = typeof cur === "number" ? cur : typeof cur === "string" ? Number(cur) : NaN;
      if (!Number.isNaN(num)) {
        parent[key] = Math.round(num * 100);
        mutated = true;
      }
    });
  } else if (rule.op === "coerce_integer") {
    applyAtTokens(root, targetTokens, 0, (parent, key) => {
      const cur = parent[key];
      const num = typeof cur === "number" ? cur : typeof cur === "string" ? Number(cur.replace(/,/g, "")) : NaN;
      if (!Number.isNaN(num)) {
        parent[key] = Math.round(num);
        mutated = true;
      }
    });
  } else if (rule.op === "coerce_number") {
    applyAtTokens(root, targetTokens, 0, (parent, key) => {
      const cur = parent[key];
      const num = typeof cur === "string" ? Number(cur.replace(/,/g, "")) : typeof cur === "number" ? cur : NaN;
      if (!Number.isNaN(num)) {
        parent[key] = num;
        mutated = true;
      }
    });
  } else if (rule.op === "coerce_string") {
    applyAtTokens(root, targetTokens, 0, (parent, key) => {
      const cur = parent[key];
      if (cur !== undefined && cur !== null && typeof cur !== "string") {
        parent[key] = String(cur);
        mutated = true;
      }
    });
  } else if (rule.op === "coerce_boolean") {
    applyAtTokens(root, targetTokens, 0, (parent, key) => {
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
    applyAtTokens(root, targetTokens, 0, (parent, key) => {
      const cur = parent[key];
      if (cur !== undefined && !Array.isArray(cur)) {
        parent[key] = [cur];
        mutated = true;
      }
    });
  } else if (rule.op === "unwrap_first_item") {
    applyAtTokens(root, targetTokens, 0, (parent, key) => {
      const cur = parent[key];
      if (Array.isArray(cur) && cur.length > 0) {
        parent[key] = cur[0];
        mutated = true;
      }
    });
  }
  return mutated;
}

function valueTypeOf(val) {
  if (val === null) return "null";
  if (Array.isArray(val)) return "array";
  if (typeof val === "number") return Number.isInteger(val) ? "integer" : "number";
  if (typeof val === "boolean") return "boolean";
  if (typeof val === "string") return "string";
  return "object";
}

function typeCompatible(expected, actual) {
  if (expected.includes(actual)) return true;
  if (expected.includes("number") && actual === "integer") return true;
  return false;
}

function validateAgainstSchema(payload, schema, path = "$") {
  const errors = [];
  const expectedTypes = Array.isArray(schema.type) ? schema.type : [schema.type];
  const actualType = valueTypeOf(payload);

  if (!typeCompatible(expectedTypes, actualType)) {
    errors.push({ path, expected: expectedTypes.join(" | "), actual: actualType });
    return errors;
  }

  if (actualType === "string" && schema.format && typeof payload === "string") {
    const actualFmt = detectStringFormat(payload);
    if (actualFmt !== schema.format) {
      errors.push({ path, expected: "string<" + schema.format + ">", actual: actualFmt ? "string<" + actualFmt + ">" : "plain string" });
    }
  }

  if (actualType === "object" && payload && !Array.isArray(payload) && schema.properties) {
    for (const reqKey of schema.required || []) {
      if (!(reqKey in payload)) {
        errors.push({ path: path + "." + reqKey, expected: "required", actual: "missing" });
      }
    }
    for (const [k, propSchema] of Object.entries(schema.properties)) {
      if (k in payload) {
        const childPath = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) ? path + "." + k : path + "[" + JSON.stringify(k) + "]";
        errors.push(...validateAgainstSchema(payload[k], propSchema, childPath));
      }
    }
  }

  if (actualType === "array" && Array.isArray(payload) && schema.items) {
    for (let i = 0; i < Math.min(payload.length, 50); i += 1) {
      errors.push(...validateAgainstSchema(payload[i], schema.items, path + "[" + i + "]"));
    }
  }

  return errors;
}

const beforeErrors = validateAgainstSchema(observed, baselineSchema);
const patched = structuredClone(observed);
let appliedCount = 0;
for (const r of rules) {
  if (applyRule(patched, r)) appliedCount += 1;
}
const afterErrors = validateAgainstSchema(patched, baselineSchema);

const summary = {
  beforeViolations: beforeErrors.length,
  afterViolations: afterErrors.length,
  appliedRules: appliedCount,
  status: afterErrors.length === 0 ? "PASS" : "FAIL",
  patched,
};

console.log(JSON.stringify(summary, null, 2));
if (afterErrors.length > 0) {
  console.error("Contract replay still has schema violations:", JSON.stringify(afterErrors, null, 2));
  process.exit(1);
}
`;

  return {
    vitest,
    pytest,
    playwright,
    jsonSchema,
    auditMarkdown,
    replayScript,
  };
}
