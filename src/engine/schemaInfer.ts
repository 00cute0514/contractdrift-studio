import type { InferredSchema, InferredType, JsonPrimitive, JsonValue, StringFormat } from "./types";

const ISO_DATETIME_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i;
const URI_RE = /^https?:\/\/[^\s/$.?#].[^\s]*$/i;
const IPV4_RE = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;
const ISO_CURRENCY_RE = /^(?:USD|EUR|GBP|JPY|KRW|CAD|AUD|CHF|SGD|HKD|CNY|INR|BRL|MXN)$/;

export function detectStringFormat(value: string): StringFormat | undefined {
  if (ISO_DATETIME_RE.test(value)) return "date-time";
  if (ISO_DATE_RE.test(value)) return "date";
  if (UUID_RE.test(value)) return "uuid";
  if (EMAIL_RE.test(value)) return "email";
  if (URI_RE.test(value)) return "uri";
  if (IPV4_RE.test(value)) return "ipv4";
  if (ISO_CURRENCY_RE.test(value)) return "iso-currency";
  return undefined;
}

function normalizeTypes(t: InferredType | InferredType[]): InferredType[] {
  return Array.isArray(t) ? t : [t];
}

function mergeTypes(a: InferredType | InferredType[], b: InferredType | InferredType[]): InferredType | InferredType[] {
  const set = new Set<InferredType>([...normalizeTypes(a), ...normalizeTypes(b)]);
  // If both integer and number exist, widen to number
  if (set.has("integer") && set.has("number")) {
    set.delete("integer");
  }
  const list = Array.from(set).sort();
  return list.length === 1 ? list[0] : list;
}

export function mergeSchemas(a: InferredSchema, b: InferredSchema): InferredSchema {
  const mergedType = mergeTypes(a.type, b.type);
  const out: InferredSchema = {
    type: mergedType,
    nullable: Boolean(a.nullable || b.nullable || normalizeTypes(mergedType).includes("null")),
  };

  if (a.format && a.format === b.format) {
    out.format = a.format;
  }

  if (typeof a.minimum === "number" || typeof b.minimum === "number") {
    out.minimum = Math.min(a.minimum ?? Infinity, b.minimum ?? Infinity);
  }
  if (typeof a.maximum === "number" || typeof b.maximum === "number") {
    out.maximum = Math.max(a.maximum ?? -Infinity, b.maximum ?? -Infinity);
  }
  if (typeof a.minLength === "number" || typeof b.minLength === "number") {
    out.minLength = Math.min(a.minLength ?? Infinity, b.minLength ?? Infinity);
  }
  if (typeof a.maxLength === "number" || typeof b.maxLength === "number") {
    out.maxLength = Math.max(a.maxLength ?? -Infinity, b.maxLength ?? -Infinity);
  }

  const samples = new Set<JsonPrimitive>();
  for (const s of a.enumSample ?? []) samples.add(s);
  for (const s of b.enumSample ?? []) samples.add(s);
  if (samples.size > 0 && samples.size <= 8) {
    out.enumSample = Array.from(samples);
  }

  if (a.properties || b.properties) {
    const propsA = a.properties ?? {};
    const propsB = b.properties ?? {};
    const allKeys = Array.from(new Set([...Object.keys(propsA), ...Object.keys(propsB)])).sort();
    const mergedProps: Record<string, InferredSchema> = {};
    for (const key of allKeys) {
      if (propsA[key] && propsB[key]) {
        mergedProps[key] = mergeSchemas(propsA[key], propsB[key]);
      } else {
        mergedProps[key] = propsA[key] ?? propsB[key];
      }
    }
    out.properties = mergedProps;
    const reqA = new Set(a.required ?? []);
    const reqB = new Set(b.required ?? []);
    out.required = allKeys.filter((k) => reqA.has(k) && reqB.has(k));
  }

  if (a.items && b.items) {
    out.items = mergeSchemas(a.items, b.items);
  } else if (a.items || b.items) {
    out.items = a.items ?? b.items;
  }

  return out;
}

export function inferJsonSchema(
  value: JsonValue,
  title = "ContractPayload",
  depth = 0
): InferredSchema {
  const isRoot = depth === 0;
  const baseHeader: Partial<InferredSchema> = isRoot
    ? { $schema: "https://json-schema.org/draft/2020-12/schema", title }
    : {};

  if (depth > 24) {
    return { ...baseHeader, type: "object" };
  }

  if (value === null) {
    return { ...baseHeader, type: "null", nullable: true, example: null };
  }

  if (typeof value === "boolean") {
    return { ...baseHeader, type: "boolean", example: value, enumSample: [value] };
  }

  if (typeof value === "number") {
    const t: InferredType = Number.isInteger(value) ? "integer" : "number";
    return {
      ...baseHeader,
      type: t,
      minimum: value,
      maximum: value,
      example: value,
    };
  }

  if (typeof value === "string") {
    const fmt = detectStringFormat(value);
    return {
      ...baseHeader,
      type: "string",
      ...(fmt ? { format: fmt } : {}),
      minLength: value.length,
      maxLength: value.length,
      example: value.length <= 48 ? value : `${value.slice(0, 45)}...`,
      enumSample: value.length <= 32 ? [value] : undefined,
    };
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return { ...baseHeader, type: "array" };
    }
    // Bound sampling to 200 items for huge telemetry arrays while staying deterministic
    const sampleLimit = Math.min(value.length, 200);
    let itemSchema = inferJsonSchema(value[0], `${title}Item`, depth + 1);
    for (let i = 1; i < sampleLimit; i += 1) {
      itemSchema = mergeSchemas(itemSchema, inferJsonSchema(value[i], `${title}Item`, depth + 1));
    }
    return {
      ...baseHeader,
      type: "array",
      items: itemSchema,
    };
  }

  const keys = Object.keys(value).sort();
  const properties: Record<string, InferredSchema> = {};
  for (const key of keys) {
    properties[key] = inferJsonSchema(value[key], key, depth + 1);
  }
  return {
    ...baseHeader,
    type: "object",
    properties,
    required: keys,
  };
}

export function formatTypeSignature(schema: InferredSchema | undefined): string {
  if (!schema) return "absent";
  const base = Array.isArray(schema.type) ? schema.type.join(" | ") : schema.type;
  return schema.format ? `${base}<${schema.format}>` : base;
}
