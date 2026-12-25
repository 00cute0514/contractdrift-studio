import { type ClientSchema, a, defineData } from "@aws-amplify/backend";

/**
 * ContractDrift Studio Data Schema (AWS Amplify Gen 2 / AppSync + DynamoDB Free Tier)
 *
 * Zero-Knowledge Guardrail:
 * Raw production payloads are scrubbed exclusively inside the client WebWorker
 * before any record reaches Amplify Data. `piiVerified` and `piiScrubbedCount`
 * audit every persisted snapshot.
 */
const schema = a.schema({
  ContractSnapshot: a
    .model({
      workspaceSlug: a.string().required(),
      title: a.string().required(),
      endpointSignature: a.string().required(),
      httpMethod: a.enum(["GET", "POST", "PUT", "PATCH", "WEBHOOK"]),
      severityScore: a.integer().required(),
      gateVerdict: a.enum(["PASS", "WARN", "BLOCK_CI"]),
      breakingCount: a.integer().required(),
      warningCount: a.integer().required(),
      safeAdditiveCount: a.integer().required(),
      piiScrubbedCount: a.integer().required(),
      piiVerified: a.boolean().required(),
      baselineSchemaJson: a.string().required(),
      observedSchemaJson: a.string().required(),
      maskedBaselineJson: a.string().required(),
      maskedObservedJson: a.string().required(),
      diffEntriesJson: a.string().required(),
      replayRulesJson: a.string(),
      workerDurationMs: a.float(),
      isPublicShowcase: a.boolean().default(false),
    })
    .secondaryIndexes((index) => [
      index("workspaceSlug").sortKeys(["severityScore"]).name("byWorkspaceSeverity"),
    ])
    .authorization((allow) => [
      allow.owner(),
      allow.publicApiKey().to(["read"]),
    ]),

  DriftAuditRun: a
    .model({
      snapshotId: a.id().required(),
      targetFramework: a.enum(["VITEST_ZOD", "PYTEST_PYDANTIC", "PLAYWRIGHT_API", "JSON_SCHEMA"]),
      replayPassedBeforePatch: a.boolean().required(),
      replayPassedAfterPatch: a.boolean().required(),
      appliedRuleCount: a.integer().required(),
      exportedBundleHash: a.string(),
      executedAtIso: a.datetime().required(),
    })
    .authorization((allow) => [
      allow.owner(),
      allow.publicApiKey().to(["read"]),
    ]),

  ReplayRuleSet: a
    .model({
      name: a.string().required(),
      endpointPattern: a.string().required(),
      rulesJson: a.string().required(),
      notes: a.string(),
    })
    .authorization((allow) => [allow.owner()]),
});

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: "userPool",
    apiKeyAuthorizationMode: {
      expiresInDays: 90,
    },
  },
});
