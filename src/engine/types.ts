export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject {
  [key: string]: JsonValue;
}
export type JsonArray = JsonValue[];

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "WEBHOOK";

export type PiiCategory =
  | "EMAIL"
  | "CREDIT_CARD"
  | "PHONE"
  | "JWT_OR_SECRET"
  | "AWS_ACCESS_KEY"
  | "SSN_OR_TAX_ID"
  | "IPV4_ADDRESS"
  | "SENSITIVE_KEY";

export type MaskMode = "format-preserving" | "deterministic-hash";

export interface PiiDetection {
  id: string;
  source: "baseline" | "observed";
  path: string;
  category: PiiCategory;
  risk: "HIGH" | "CRITICAL" | "MEDIUM";
  previewOriginal: string;
  maskedValue: string;
  redacted: boolean;
  reason: string;
}

export interface ScrubResult {
  masked: JsonValue;
  detections: PiiDetection[];
  redactedCount: number;
  scannedNodes: number;
}

export type InferredType =
  | "object"
  | "array"
  | "string"
  | "integer"
  | "number"
  | "boolean"
  | "null";

export type StringFormat =
  | "date-time"
  | "date"
  | "uuid"
  | "email"
  | "uri"
  | "ipv4"
  | "iso-currency";

export interface InferredSchema {
  $schema?: string;
  title?: string;
  type: InferredType | InferredType[];
  format?: StringFormat;
  properties?: Record<string, InferredSchema>;
  required?: string[];
  items?: InferredSchema;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  enumSample?: JsonPrimitive[];
  nullable?: boolean;
  example?: JsonPrimitive;
}

export type DriftKind =
  | "BREAKING_REMOVED"
  | "BREAKING_TYPE_CHANGED"
  | "BREAKING_NULLABILITY"
  | "BREAKING_FORMAT_DRIFT"
  | "BREAKING_ARRAY_DRIFT"
  | "WARN_ENUM_OR_RANGE"
  | "SAFE_ADDITIVE";

export type DriftSeverity = "BREAKING" | "WARNING" | "SAFE";

export type ReplayTransformOp =
  | "rename_key"
  | "coerce_number"
  | "coerce_integer"
  | "coerce_string"
  | "coerce_boolean"
  | "default_if_null_or_missing"
  | "scale_multiply_100"
  | "wrap_in_array"
  | "unwrap_first_item";

export interface ReplayRule {
  id: string;
  enabled: boolean;
  op: ReplayTransformOp;
  targetPath: string;
  sourcePath?: string;
  fallbackValue?: JsonValue;
  rationale: string;
}

export interface DriftChange {
  id: string;
  path: string;
  kind: DriftKind;
  severity: DriftSeverity;
  baselineType: string;
  observedType: string;
  baselineSample?: string;
  observedSample?: string;
  summary: string;
  impact: string;
  suggestedRule?: ReplayRule;
}

export type GateVerdict = "PASS" | "WARN" | "BLOCK_CI";

export interface StateMachineStage {
  id: string;
  label: string;
  sublabel: string;
  status: "done" | "alert" | "warn" | "pass";
  metric: string;
}

export interface ReplayValidationError {
  path: string;
  expected: string;
  actual: string;
  message: string;
}

export interface ReplayExecutionResult {
  beforeErrors: ReplayValidationError[];
  afterErrors: ReplayValidationError[];
  patchedPayload: JsonValue;
  appliedRuleIds: string[];
  passedBefore: boolean;
  passedAfter: boolean;
  durationMs: number;
  logs: string[];
}

export interface GeneratedFiles {
  vitest: string;
  pytest: string;
  playwright: string;
  jsonSchema: string;
  auditMarkdown: string;
  replayScript: string;
}

export interface AnalysisRequest {
  title: string;
  endpointSignature: string;
  httpMethod: HttpMethod;
  baselineText: string;
  observedText: string;
  maskMode: MaskMode;
  enablePiiMasking: boolean;
  customRules?: ReplayRule[];
}

export interface AnalysisReport {
  ok: true;
  workerUsed: boolean;
  durationMs: number;
  baselineSchema: InferredSchema;
  observedSchema: InferredSchema;
  maskedBaseline: JsonValue;
  maskedObserved: JsonValue;
  piiDetections: PiiDetection[];
  piiRedactedCount: number;
  piiUnmaskedCount: number;
  piiVerified: boolean;
  exportLocked: boolean;
  changes: DriftChange[];
  breakingCount: number;
  warningCount: number;
  safeAdditiveCount: number;
  severityScore: number;
  gateVerdict: GateVerdict;
  stateMachine: StateMachineStage[];
  suggestedRules: ReplayRule[];
  replay: ReplayExecutionResult;
  generated: GeneratedFiles;
}

export interface AnalysisError {
  ok: false;
  side: "baseline" | "observed" | "engine";
  message: string;
  line?: number;
  column?: number;
}

export type AnalysisOutcome = AnalysisReport | AnalysisError;

export interface ScenarioPreset {
  id: string;
  title: string;
  category: string;
  endpointSignature: string;
  httpMethod: HttpMethod;
  incidentNote: string;
  baseline: JsonObject;
  observed: JsonObject;
}

export interface VaultSnapshot {
  id: string;
  workspaceSlug: string;
  title: string;
  endpointSignature: string;
  httpMethod: HttpMethod;
  severityScore: number;
  gateVerdict: GateVerdict;
  breakingCount: number;
  warningCount: number;
  safeAdditiveCount: number;
  piiScrubbedCount: number;
  piiVerified: boolean;
  maskedBaselineJson: string;
  maskedObservedJson: string;
  baselineSchemaJson: string;
  observedSchemaJson: string;
  diffEntriesJson: string;
  replayRulesJson?: string;
  diffCount: number;
  workerDurationMs: number;
  storageTier: "local-indexeddb" | "amplify-cloud";
  remoteId?: string;
  createdAt: string;
}
