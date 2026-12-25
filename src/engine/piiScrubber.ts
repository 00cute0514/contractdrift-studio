import type {
  JsonArray,
  JsonObject,
  JsonValue,
  MaskMode,
  PiiCategory,
  PiiDetection,
  ScrubResult,
} from "./types";

const EMAIL_RE = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i;
const PHONE_RE = /^(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?)\d{3,4}[\s.-]?\d{4}$/;
const JWT_RE = /^eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}$/;
const AWS_KEY_RE = /^(?:AKIA|ASIA|AIDA)[A-Z0-9]{16}$/;
const SECRET_PREFIX_RE = /^(?:sk_live_|sk_test_|pk_live_|rk_live_|ghp_|gho_|xoxb-|Bearer\s+)[A-Za-z0-9._-]{10,}$/;
const SSN_RE = /^\d{3}-\d{2}-\d{4}$/;
const IPV4_RE = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;
const CARD_DIGITS_RE = /^(?:\d[ -]?){13,19}$/;

const SENSITIVE_KEY_RE =
  /(?:^|_)(?:email|phone|mobile|tel|ssn|tax_id|card_number|pan|cvv|secret|token|api_key|apikey|authorization|password|passwd|private_key|customer_name|full_name|street_address|billing_address)(?:$|_)/i;

/** Deterministic FNV-1a 64-bit hex hash (zero external crypto overhead, referential integrity preserved). */
export function deterministicToken(input: string, salt = "cdrift-zk-v1"): string {
  let h1 = 0x811c9dc5;
  let h2 = 0xcbf29ce4;
  const full = `${salt}:${input}`;
  for (let i = 0; i < full.length; i += 1) {
    const c = full.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + ((i * 31) & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  const partA = (h1 >>> 0).toString(16).padStart(8, "0");
  const partB = (h2 >>> 0).toString(16).padStart(8, "0");
  return `${partA}${partB}`.slice(0, 10);
}

/** Standard Luhn checksum for payment card primary account numbers (PAN). */
export function isValidLuhnCard(raw: string): boolean {
  if (!CARD_DIGITS_RE.test(raw.trim())) return false;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let doubleNext = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = Number(digits[i]);
    if (doubleNext) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    doubleNext = !doubleNext;
  }
  return sum % 10 === 0;
}

function redactPreview(value: string): string {
  if (value.length <= 6) return "***";
  return `${value.slice(0, 3)}***${value.slice(-2)}`;
}

function formatMasked(
  category: PiiCategory,
  value: string,
  mode: MaskMode
): string {
  const hash = deterministicToken(`${category}:${value}`);
  if (mode === "deterministic-hash") {
    return `pii_${category.toLowerCase()}_${hash}`;
  }
  switch (category) {
    case "EMAIL":
      return `redacted.${hash.slice(0, 8)}@masked.invalid`;
    case "CREDIT_CARD": {
      const digits = value.replace(/\D/g, "");
      const last4 = digits.slice(-4).padStart(4, "0");
      return `4000-0000-0000-${last4}`;
    }
    case "PHONE": {
      const mid = String(parseInt(hash.slice(0, 4), 16) % 100).padStart(2, "0");
      const last = String(parseInt(hash.slice(4, 8), 16) % 10000).padStart(4, "0");
      return `+1-555-01${mid}-${last}`;
    }
    case "JWT_OR_SECRET":
      return `redacted_secret_${hash}`;
    case "AWS_ACCESS_KEY":
      return `AKIAREDACTED${hash.slice(0, 8).toUpperCase()}`;
    case "SSN_OR_TAX_ID": {
      const last = String(parseInt(hash.slice(0, 6), 16) % 10000).padStart(4, "0");
      return `000-00-${last}`;
    }
    case "IPV4_ADDRESS":
      return `192.0.2.${(parseInt(hash.slice(0, 2), 16) % 250) + 1}`;
    case "SENSITIVE_KEY":
      return `redacted_field_${hash}`;
  }
}

interface Classification {
  category: PiiCategory;
  risk: "HIGH" | "CRITICAL" | "MEDIUM";
  reason: string;
}

function isAlreadyMaskedToken(trimmed: string): boolean {
  return (
    trimmed.endsWith("@masked.invalid") ||
    trimmed.startsWith("AKIAREDACTED") ||
    trimmed.startsWith("4000-0000-0000-") ||
    trimmed.startsWith("+1-555-01") ||
    trimmed.startsWith("000-00-") ||
    trimmed.startsWith("192.0.2.") ||
    trimmed.startsWith("redacted_secret_") ||
    trimmed.startsWith("redacted_field_") ||
    trimmed.startsWith("pii_")
  );
}

function classifyString(keyName: string | null, value: string): Classification | null {
  const trimmed = value.trim();
  if (!trimmed || isAlreadyMaskedToken(trimmed)) return null;

  if (AWS_KEY_RE.test(trimmed)) {
    return {
      category: "AWS_ACCESS_KEY",
      risk: "CRITICAL",
      reason: "Matched AWS IAM access key identifier prefix",
    };
  }
  if (JWT_RE.test(trimmed) || SECRET_PREFIX_RE.test(trimmed)) {
    return {
      category: "JWT_OR_SECRET",
      risk: "CRITICAL",
      reason: "Matched JWT signature or live API bearer secret",
    };
  }
  if (isValidLuhnCard(trimmed)) {
    return {
      category: "CREDIT_CARD",
      risk: "CRITICAL",
      reason: "Passed Luhn checksum for payment card PAN",
    };
  }
  if (SSN_RE.test(trimmed)) {
    return {
      category: "SSN_OR_TAX_ID",
      risk: "CRITICAL",
      reason: "Matched national tax / SSN numeric structure",
    };
  }
  if (EMAIL_RE.test(trimmed)) {
    return {
      category: "EMAIL",
      risk: "HIGH",
      reason: "Matched RFC-5322 personal email address",
    };
  }
  if (IPV4_RE.test(trimmed) && !trimmed.startsWith("192.0.2.")) {
    return {
      category: "IPV4_ADDRESS",
      risk: "MEDIUM",
      reason: "Matched routable client IPv4 address",
    };
  }
  if (PHONE_RE.test(trimmed) && trimmed.replace(/\D/g, "").length >= 10) {
    return {
      category: "PHONE",
      risk: "HIGH",
      reason: "Matched E.164 / regional subscriber phone number",
    };
  }
  if (keyName && SENSITIVE_KEY_RE.test(keyName)) {
    if (!trimmed.startsWith("redacted_") && !trimmed.startsWith("pii_")) {
      return {
        category: "SENSITIVE_KEY",
        risk: "MEDIUM",
        reason: `Sensitive schema property name "${keyName}"`,
      };
    }
  }
  return null;
}

export function scrubPayloadPii(
  payload: JsonValue,
  source: "baseline" | "observed",
  mode: MaskMode = "format-preserving",
  enabled = true
): ScrubResult {
  const detections: PiiDetection[] = [];
  let scannedNodes = 0;
  let seq = 0;

  function visit(node: JsonValue, path: string, keyName: string | null, depth: number): JsonValue {
    scannedNodes += 1;
    if (depth > 32) return node;

    if (typeof node === "string") {
      const hit = classifyString(keyName, node);
      if (hit) {
        const maskedValue = enabled ? formatMasked(hit.category, node, mode) : node;
        seq += 1;
        detections.push({
          id: `${source}-pii-${seq}`,
          source,
          path,
          category: hit.category,
          risk: hit.risk,
          previewOriginal: redactPreview(node),
          maskedValue: enabled ? maskedValue : "(UNMASKED — REDACTION PAUSED)",
          redacted: enabled,
          reason: hit.reason,
        });
        return maskedValue;
      }
      return node;
    }

    if (Array.isArray(node)) {
      const out: JsonArray = new Array(node.length);
      for (let i = 0; i < node.length; i += 1) {
        out[i] = visit(node[i], `${path}[${i}]`, null, depth + 1);
      }
      return out;
    }

    if (node !== null && typeof node === "object") {
      const out: JsonObject = {};
      for (const [k, v] of Object.entries(node)) {
        const childPath = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k)
          ? `${path}.${k}`
          : `${path}["${k}"]`;
        out[k] = visit(v, childPath, k, depth + 1);
      }
      return out;
    }

    return node;
  }

  const masked = visit(payload, "$", null, 0);
  const redactedCount = enabled ? detections.length : 0;
  return { masked, detections, redactedCount, scannedNodes };
}

/**
 * Returns ALL unmasked PII detections (CRITICAL, HIGH, and MEDIUM — including SENSITIVE_KEY
 * such as full_name/customer_name and routable IPv4 addresses).
 */
export function findUnmaskedPii(payload: JsonValue): PiiDetection[] {
  const probe = scrubPayloadPii(payload, "observed", "format-preserving", false);
  return probe.detections;
}

/** Guard used across Copy, Download, Share URL, Vault, ZIP Export, and Amplify Cloud adapters. */
export function containsUnmaskedPii(payload: JsonValue): boolean {
  return findUnmaskedPii(payload).length > 0;
}

/** Backwards-compatible alias enforcing the same full CRITICAL/HIGH/MEDIUM unmasked PII boundary. */
export function findUnmaskedCriticalPii(payload: JsonValue): PiiDetection[] {
  return findUnmaskedPii(payload);
}

/** Backwards-compatible alias enforcing the same full CRITICAL/HIGH/MEDIUM unmasked PII boundary. */
export function containsUnmaskedCriticalPii(payload: JsonValue): boolean {
  return containsUnmaskedPii(payload);
}
