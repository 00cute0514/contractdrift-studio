import { describe, expect, it } from "vitest";
import { estimateAmplifyFreeTierCost } from "../src/services/costModel";
import {
  decodeShareableHash,
  encodeShareableHash,
} from "../src/services/vaultAdapter";
import {
  confirmCognitoSignUp,
  signInWithCognito,
  signOutCognito,
  signUpWithCognito,
} from "../src/services/amplifyBridge";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

describe("AWS Amplify Free Tier Cost Model", () => {
  it("proves $0.00 monthly and $0.00 per 1,000 sessions within Amplify Free Tier allowances", () => {
    const res = estimateAmplifyFreeTierCost({
      monthlySessions: 1000,
      avgPayloadKb: 12,
      savedSnapshotsPerMonth: 250,
      activeTeamMembers: 25,
    });
    expect(res.totalMonthlyUsd).toBe(0);
    expect(res.marginalCostPer1kSessionsUsd).toBe(0);
    expect(res.fitsFreeTier).toBe(true);
  });

  it("scales transparently once usage exceeds Free Tier allowances", () => {
    const res = estimateAmplifyFreeTierCost({
      monthlySessions: 200_000,
      avgPayloadKb: 64,
      savedSnapshotsPerMonth: 100_000,
      activeTeamMembers: 12_000,
    });
    expect(res.totalMonthlyUsd).toBeGreaterThan(0);
    expect(res.fitsFreeTier).toBe(false);
  });
});

describe("Shareable Snapshot Hash Codec & Amplify Gen 2 Deployment Integrity", () => {
  it("round-trips masked snapshots cleanly through URL hash encoding", () => {
    const hash = encodeShareableHash('{"a":1}', '{"a":"1"}', "Numeric Drift");
    expect(hash.startsWith("#snapshot=")).toBe(true);
    const decoded = decodeShareableHash(hash);
    expect(decoded).toEqual({
      title: "Numeric Drift",
      baseline: '{"a":1}',
      observed: '{"a":"1"}',
    });
  });

  it("configures Amplify Gen 2 pipeline-deploy and sandbox with --outputs-out-dir public (P1-02)", async () => {
    const root = path.resolve(process.cwd());
    const requiredFiles = [
      "amplify/auth/resource.ts",
      "amplify/data/resource.ts",
      "amplify/backend.ts",
      "amplify.yml",
      "scripts/sync-amplify-outputs.mjs",
      "public/amplify_outputs.example.json",
      "public/amplify_outputs.json",
      "LICENSE",
    ];
    for (const rel of requiredFiles) {
      expect(fs.existsSync(path.join(root, rel)), `Missing ${rel}`).toBe(true);
    }

    // Verify no stale unverified Supabase SQL migration or amplify.jsonc remains (P1-03)
    expect(fs.existsSync(path.join(root, "migrations/0001_initial_contract_drift.sql"))).toBe(false);
    expect(fs.existsSync(path.join(root, "amplify.jsonc"))).toBe(false);

    const amplifyYml = fs.readFileSync(path.join(root, "amplify.yml"), "utf8");
    expect(amplifyYml).toContain("--outputs-out-dir public");

    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["amplify:sandbox"]).toContain("--outputs-out-dir public");
    expect(pkg.scripts["prebuild"]).toContain("sync-amplify-outputs.mjs");
    expect(pkg.scripts["test:e2e"]).toBeTruthy();

    // Verify sync-amplify-outputs.mjs:
    // (a) seeds missing public/amplify_outputs.json from public/amplify_outputs.example.json on clean Git clone
    // (b) copies live root outputs into placeholder public/amplify_outputs.json
    // (c) NEVER overwrites an already-live public/amplify_outputs.json with a stale root file (P1-02 / P2-02)
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cdrift-outputs-"));
    const scriptPath = path.join(root, "scripts", "sync-amplify-outputs.mjs");
    try {
      fs.mkdirSync(path.join(tmpDir, "public"), { recursive: true });
      const examplePayload = { version: "1", mode: "local-edge-sandbox", note: "tracked-example" };
      fs.writeFileSync(
        path.join(tmpDir, "public", "amplify_outputs.example.json"),
        JSON.stringify(examplePayload, null, 2),
        "utf8"
      );

      // (a) Clean Git clone: no public/amplify_outputs.json, no root file -> seeds from example
      execFileSync(process.execPath, [scriptPath], { cwd: tmpDir, encoding: "utf8" });
      const seeded = JSON.parse(
        fs.readFileSync(path.join(tmpDir, "public", "amplify_outputs.json"), "utf8")
      ) as Record<string, unknown>;
      expect(seeded).toEqual(examplePayload);

      // (b) Placeholder public + live root -> copies live root into public
      const rootLivePayload = {
        version: "1",
        auth: { user_pool_id: "us-east-1_root_old" },
        data: {
          url: "https://root-old.appsync-api.us-east-1.amazonaws.com/graphql",
          aws_region: "us-east-1",
        },
      };
      fs.writeFileSync(
        path.join(tmpDir, "amplify_outputs.json"),
        JSON.stringify(rootLivePayload, null, 2),
        "utf8"
      );
      execFileSync(process.execPath, [scriptPath], { cwd: tmpDir, encoding: "utf8" });
      const copied = JSON.parse(
        fs.readFileSync(path.join(tmpDir, "public", "amplify_outputs.json"), "utf8")
      ) as Record<string, unknown>;
      expect(copied).toEqual(rootLivePayload);

      // (c) Newer live public + stale root -> MUST preserve live public (never clobber!)
      const newerPublicLive = {
        version: "1",
        auth: { user_pool_id: "us-east-1_public_live_new" },
        data: {
          url: "https://public-new.appsync-api.us-east-1.amazonaws.com/graphql",
          aws_region: "us-east-1",
        },
      };
      fs.writeFileSync(
        path.join(tmpDir, "public", "amplify_outputs.json"),
        JSON.stringify(newerPublicLive, null, 2),
        "utf8"
      );
      execFileSync(process.execPath, [scriptPath], { cwd: tmpDir, encoding: "utf8" });
      const preserved = JSON.parse(
        fs.readFileSync(path.join(tmpDir, "public", "amplify_outputs.json"), "utf8")
      ) as Record<string, unknown>;
      expect(preserved).toEqual(newerPublicLive);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("handles Cognito auth actions gracefully in local-edge-sandbox mode without throwing (P1-03)", async () => {
    const si = await signInWithCognito("dev@example.com", "Password123!");
    expect(si.ok).toBe(false);
    expect(si.message).toContain("--outputs-out-dir public");

    const su = await signUpWithCognito("dev@example.com", "Password123!");
    expect(su.ok).toBe(false);

    const cf = await confirmCognitoSignUp("dev@example.com", "123456");
    expect(cf.ok).toBe(false);

    const so = await signOutCognito();
    expect(so.ok).toBe(true);
  });
});
