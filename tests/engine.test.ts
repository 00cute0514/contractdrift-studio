import { describe, expect, it } from "vitest";
import { runAnalysisSync } from "../src/engine/analyze";
import {
  containsUnmaskedCriticalPii,
  isValidLuhnCard,
  scrubPayloadPii,
} from "../src/engine/piiScrubber";
import { inferJsonSchema } from "../src/engine/schemaInfer";
import { runReplaySandbox } from "../src/engine/replayRunner";
import { SCENARIO_PRESETS } from "../src/engine/presets";
import {
  encodeShareableHash,
  saveVaultSnapshot,
  verifyPayloadZeroKnowledgeSafe,
} from "../src/services/vaultAdapter";
import { exportRegressionBundleZip } from "../src/services/bundleExporter";
import type { VaultSnapshot } from "../src/engine/types";

const STRICT_PHONE_MASK_RE = /^\+1-555-01\d{2}-\d{4}$/;
const STRICT_SSN_MASK_RE = /^000-00-\d{4}$/;

describe("Zero-Knowledge PII Scrubber", () => {
  it("detects and masks Luhn credit cards, emails, JWTs, AWS keys, phones, and IPv4 deterministically", () => {
    expect(isValidLuhnCard("4242-4242-4242-4242")).toBe(true);
    expect(isValidLuhnCard("4242-4242-4242-4243")).toBe(false);

    const raw = {
      email: "alice@example.com",
      card: "4242-4242-4242-4242",
      awsKey: "AKIAIOSFODNN7EXAMPLE",
      jwt: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
      ip: "203.0.113.42",
      phone: "+1-415-555-0194",
      ssn: "123-45-6789",
    };

    const run1 = scrubPayloadPii(raw, "observed", "format-preserving", true);
    const run2 = scrubPayloadPii(raw, "observed", "format-preserving", true);

    expect(run1.detections.length).toBe(7);
    expect(run1.redactedCount).toBe(7);
    expect(run1.masked).toEqual(run2.masked);
    expect(JSON.stringify(run1.masked)).not.toContain("alice@example.com");
    expect(JSON.stringify(run1.masked)).not.toContain("4242-4242");
    expect(JSON.stringify(run1.masked)).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(containsUnmaskedCriticalPii(run1.masked)).toBe(false);
    expect(containsUnmaskedCriticalPii(raw)).toBe(true);

    // P2-01 regression: phone and SSN masks must contain ONLY decimal digits (no hex a-f)
    const maskedObj = run1.masked as Record<string, string>;
    expect(maskedObj.phone).toMatch(STRICT_PHONE_MASK_RE);
    expect(maskedObj.ssn).toMatch(STRICT_SSN_MASK_RE);

    // Idempotency: re-scrubbing already masked output yields 0 new detections
    const run3 = scrubPayloadPii(run1.masked, "observed", "format-preserving", true);
    expect(run3.detections.length).toBe(0);
    expect(run3.masked).toEqual(run1.masked);
  });

  it("never leaks hex letters into format-preserving phone masks across 100 distinct inputs (P2-01)", () => {
    for (let i = 0; i < 100; i += 1) {
      const phone = `+1-415-555-${String(1000 + i).padStart(4, "0")}`;
      const res = scrubPayloadPii({ phone }, "observed", "format-preserving", true);
      const maskedPhone = (res.masked as { phone: string }).phone;
      expect(maskedPhone).toMatch(STRICT_PHONE_MASK_RE);
      expect(/[a-f]/i.test(maskedPhone)).toBe(false);
    }
  });

  it("unconditionally blocks Vault save, Share URL, and ZIP export when masking is disabled or PII is raw (P1-04)", async () => {
    const preset = SCENARIO_PRESETS[0];
    const unmaskedOutcome = runAnalysisSync({
      title: preset.title,
      endpointSignature: preset.endpointSignature,
      httpMethod: preset.httpMethod,
      baselineText: JSON.stringify(preset.baseline),
      observedText: JSON.stringify(preset.observed),
      maskMode: "format-preserving",
      enablePiiMasking: false,
    });

    expect(unmaskedOutcome.ok).toBe(true);
    if (!unmaskedOutcome.ok) return;

    expect(unmaskedOutcome.piiRedactedCount).toBe(0);
    expect(unmaskedOutcome.piiUnmaskedCount).toBeGreaterThan(0);
    expect(unmaskedOutcome.piiVerified).toBe(false);
    expect(unmaskedOutcome.exportLocked).toBe(true);
    expect(unmaskedOutcome.generated.vitest).toContain("PII Scrubbing Paused — Export Locked");

    // 1) Vault save MUST block even when piiVerified is false (previously bypassed due to inverted if!)
    const snapFalse: VaultSnapshot = {
      id: "test-block-1",
      workspaceSlug: "default",
      title: preset.title,
      endpointSignature: preset.endpointSignature,
      httpMethod: preset.httpMethod,
      severityScore: unmaskedOutcome.severityScore,
      gateVerdict: unmaskedOutcome.gateVerdict,
      breakingCount: unmaskedOutcome.breakingCount,
      warningCount: unmaskedOutcome.warningCount,
      safeAdditiveCount: unmaskedOutcome.safeAdditiveCount,
      piiScrubbedCount: 0,
      piiVerified: false,
      maskedBaselineJson: JSON.stringify(unmaskedOutcome.maskedBaseline),
      maskedObservedJson: JSON.stringify(unmaskedOutcome.maskedObserved),
      baselineSchemaJson: JSON.stringify(unmaskedOutcome.baselineSchema),
      observedSchemaJson: JSON.stringify(unmaskedOutcome.observedSchema),
      diffEntriesJson: JSON.stringify(unmaskedOutcome.changes),
      diffCount: unmaskedOutcome.changes.length,
      workerDurationMs: 1,
      storageTier: "local-indexeddb",
      createdAt: new Date().toISOString(),
    };
    const saveRes1 = await saveVaultSnapshot(snapFalse);
    expect(saveRes1.blockedReason).toBeTruthy();

    // 2) Vault save MUST ALSO block when ONLY baseline contains plaintext PII (e.g., raw phone or email)
    const cleanObs = JSON.stringify({ status: "ok" });
    const rawPhoneBase = JSON.stringify({ contact_phone: "+1-415-555-0194" });
    const guardCheck = verifyPayloadZeroKnowledgeSafe(rawPhoneBase, cleanObs);
    expect(guardCheck.safe).toBe(false);

    const saveRes2 = await saveVaultSnapshot({
      ...snapFalse,
      id: "test-block-2",
      piiVerified: true,
      maskedBaselineJson: rawPhoneBase,
      maskedObservedJson: cleanObs,
    });
    expect(saveRes2.blockedReason).toBeTruthy();

    // 3) Shareable URL hash MUST throw on unmasked PII
    expect(() =>
      encodeShareableHash(
        JSON.stringify(unmaskedOutcome.maskedBaseline),
        JSON.stringify(unmaskedOutcome.maskedObserved),
        preset.title
      )
    ).toThrow(/unmasked PII/i);

    // 4) ZIP export MUST reject on unmasked PII
    await expect(
      exportRegressionBundleZip(preset.title, unmaskedOutcome)
    ).rejects.toThrow(/Export Locked/i);

    // 5) Generated code artifacts MUST NOT contain plaintext card/email/phone even while locked (P1-04 R2)
    for (const code of [
      unmaskedOutcome.generated.vitest,
      unmaskedOutcome.generated.pytest,
      unmaskedOutcome.generated.playwright,
      unmaskedOutcome.generated.jsonSchema,
      unmaskedOutcome.generated.replayScript,
    ]) {
      expect(code).not.toContain("4242-4242-4242-4242");
      expect(code).not.toContain("elena.park@northstar-ops.example");
      expect(code).not.toContain("+1-415-555-0194");
    }
  });

  it("blocks export, ZIP, Share URL, Vault save, and raw codegen when only MEDIUM SENSITIVE_KEY (full_name) is unmasked (P1-04 R2)", async () => {
    const baseline = { full_name: "Jordan Mercer", amount: 1200 };
    const observed = { full_name: "Jordan Mercer", amount: null };

    const outcome = runAnalysisSync({
      title: "Sensitive Key Full Name Only",
      endpointSignature: "/api/v1/profile/billing",
      httpMethod: "POST",
      baselineText: JSON.stringify(baseline),
      observedText: JSON.stringify(observed),
      maskMode: "format-preserving",
      enablePiiMasking: false,
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    expect(outcome.piiRedactedCount).toBe(0);
    expect(outcome.piiUnmaskedCount).toBe(2);
    expect(outcome.piiVerified).toBe(false);
    expect(outcome.exportLocked).toBe(true);
    expect(containsUnmaskedCriticalPii(outcome.maskedBaseline)).toBe(true);

    // ZIP export MUST be blocked
    await expect(
      exportRegressionBundleZip("Sensitive Key Full Name Only", outcome)
    ).rejects.toThrow(/Export Locked/i);

    // Share URL MUST be blocked
    expect(() =>
      encodeShareableHash(
        JSON.stringify(outcome.maskedBaseline),
        JSON.stringify(outcome.maskedObserved),
        "Sensitive Key Full Name Only"
      )
    ).toThrow(/unmasked PII/i);

    // Vault save MUST be blocked
    const guard = verifyPayloadZeroKnowledgeSafe(
      JSON.stringify(outcome.maskedBaseline),
      JSON.stringify(outcome.maskedObserved)
    );
    expect(guard.safe).toBe(false);

    // Generated code artifacts MUST NOT leak plaintext full_name
    for (const code of [
      outcome.generated.vitest,
      outcome.generated.pytest,
      outcome.generated.playwright,
      outcome.generated.jsonSchema,
      outcome.generated.replayScript,
    ]) {
      expect(code).not.toContain("Jordan Mercer");
    }
  });
});

describe("JSON Schema Draft 2020-12 Inference", () => {
  it("infers nested objects, formats, integer vs number, and homogeneous array items", () => {
    const schema = inferJsonSchema({
      id: "550e8400-e29b-41d4-a716-446655440000",
      created_at: "2026-12-25T10:00:00Z",
      birth_date: "2026-12-25",
      host_ip: "192.0.2.44",
      currency: "USD",
      amount_cents: 4990,
      items: [
        { qty: 1, price: 10.5 },
        { qty: 2, price: 20 },
      ],
    });

    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(schema.properties?.id.format).toBe("uuid");
    expect(schema.properties?.created_at.format).toBe("date-time");
    expect(schema.properties?.birth_date.format).toBe("date");
    expect(schema.properties?.host_ip.format).toBe("ipv4");
    expect(schema.properties?.currency.format).toBe("iso-currency");
    expect(schema.properties?.amount_cents.type).toBe("integer");
    expect(schema.properties?.items.items?.properties?.price.type).toBe("number");
  });
});

describe("End-to-End Presets: Diff, Codegen, and Replay Recovery", () => {
  for (const preset of SCENARIO_PRESETS) {
    it(`detects breaking drifts and restores 100% contract compliance via replay for [${preset.id}]`, () => {
      const outcome = runAnalysisSync({
        title: preset.title,
        endpointSignature: preset.endpointSignature,
        httpMethod: preset.httpMethod,
        baselineText: JSON.stringify(preset.baseline),
        observedText: JSON.stringify(preset.observed),
        maskMode: "format-preserving",
        enablePiiMasking: true,
      });

      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;

      expect(outcome.breakingCount).toBeGreaterThan(0);
      expect(outcome.gateVerdict).toBe("BLOCK_CI");
      expect(outcome.piiRedactedCount).toBeGreaterThan(0);
      expect(outcome.piiUnmaskedCount).toBe(0);
      expect(outcome.exportLocked).toBe(false);
      expect(outcome.replay.passedBefore).toBe(false);
      expect(outcome.replay.passedAfter).toBe(true);
      expect(outcome.replay.afterErrors.length).toBe(0);

      // Verify all generated outputs are non-empty and free of raw email/card PII
      expect(outcome.generated.vitest).toContain("BaselineContractSchema");
      expect(outcome.generated.pytest).toContain("BaseModel");
      expect(outcome.generated.playwright).toContain("interceptedCount");
      expect(outcome.generated.jsonSchema).toContain("draft/2020-12");
      expect(outcome.generated.auditMarkdown).toContain("BLOCK_CI");
      expect(outcome.generated.replayScript).toContain("validateAgainstSchema");
    });
  }

  it("returns structured line/column error for malformed JSON without crashing", () => {
    const outcome = runAnalysisSync({
      title: "Broken JSON",
      endpointSignature: "/broken",
      httpMethod: "POST",
      baselineText: '{"ok": true}',
      observedText: '{\n  "bad": \n}',
      maskMode: "format-preserving",
      enablePiiMasking: true,
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.side).toBe("observed");
      expect(outcome.message.length).toBeGreaterThan(4);
    }
  });

  it("keeps replay failing when adapter rules are disabled", () => {
    const preset = SCENARIO_PRESETS[0];
    const base = runAnalysisSync({
      title: preset.title,
      endpointSignature: preset.endpointSignature,
      httpMethod: preset.httpMethod,
      baselineText: JSON.stringify(preset.baseline),
      observedText: JSON.stringify(preset.observed),
      maskMode: "format-preserving",
      enablePiiMasking: true,
    });
    expect(base.ok).toBe(true);
    if (!base.ok) return;

    const disabledRules = base.suggestedRules.map((r) => ({ ...r, enabled: false }));
    const replayDisabled = runReplaySandbox(
      base.baselineSchema,
      base.maskedObserved,
      disabledRules
    );
    expect(replayDisabled.passedBefore).toBe(false);
    expect(replayDisabled.passedAfter).toBe(false);
    expect(replayDisabled.afterErrors.length).toBeGreaterThan(0);
  });
});
