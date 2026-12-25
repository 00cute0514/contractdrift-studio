#!/usr/bin/env node
/**
 * Ensures `public/amplify_outputs.json` is always available for local/CI runs without
 * ever overwriting live Amplify Gen 2 credentials already generated in `public/`.
 *
 * Precedence:
 * 1. Existing live `public/amplify_outputs.json` (contains `auth` or `data`) -> PRESERVE (never overwrite with stale root file).
 * 2. Live root `amplify_outputs.json` (contains `auth` or `data`) -> SYNC into `public/amplify_outputs.json`.
 * 3. Missing `public/amplify_outputs.json` (clean Git clone) -> SEED from tracked `public/amplify_outputs.example.json` (or default placeholder).
 * 4. Existing local-edge-sandbox placeholder in `public/amplify_outputs.json` -> KEEP as-is.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = process.cwd();

const DEFAULT_PLACEHOLDER = {
  version: "1",
  mode: "local-edge-sandbox",
  note: "Local placeholder for zero-404 offline preview. Overwritten with live Cognito/AppSync credentials via `npx ampx sandbox --outputs-out-dir public` or `npx ampx pipeline-deploy --outputs-out-dir public`.",
};

function readJsonSafe(filePath) {
  if (!fs.existsSync(filePath)) return { exists: false, raw: null, parsed: null };
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return { exists: true, raw, parsed };
  } catch (err) {
    return {
      exists: true,
      raw: null,
      parsed: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function hasLiveAmplifyConfig(obj) {
  return Boolean(obj && typeof obj === "object" && ("data" in obj || "auth" in obj));
}

export function syncAmplifyOutputs(baseDir = rootDir) {
  const rootSrc = path.join(baseDir, "amplify_outputs.json");
  const dst = path.join(baseDir, "public", "amplify_outputs.json");
  const exampleSrc = path.join(baseDir, "public", "amplify_outputs.example.json");

  const dstInfo = readJsonSafe(dst);
  const rootInfo = readJsonSafe(rootSrc);

  // 1. Protect already-generated live public/amplify_outputs.json from stale root files
  if (dstInfo.exists && hasLiveAmplifyConfig(dstInfo.parsed)) {
    return {
      synced: false,
      action: "preserved-live-public",
      reason:
        "Live public/amplify_outputs.json already exists; preserving it (ignoring any root amplify_outputs.json).",
    };
  }

  // 2. If root has live credentials and public does not, copy root into public
  if (rootInfo.exists && hasLiveAmplifyConfig(rootInfo.parsed) && rootInfo.raw !== null) {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, rootInfo.raw, "utf8");
    return {
      synced: true,
      action: "synced-from-root",
      reason: "Copied live root amplify_outputs.json into public/amplify_outputs.json.",
    };
  }

  // 3. On clean Git clone (public/amplify_outputs.json missing), seed from tracked example
  if (!dstInfo.exists) {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (fs.existsSync(exampleSrc)) {
      const sampleRaw = fs.readFileSync(exampleSrc, "utf8");
      fs.writeFileSync(dst, sampleRaw, "utf8");
      return {
        synced: true,
        action: "seeded-from-example",
        reason:
          "Seeded missing public/amplify_outputs.json from tracked public/amplify_outputs.example.json.",
      };
    }
    fs.writeFileSync(dst, `${JSON.stringify(DEFAULT_PLACEHOLDER, null, 2)}\n`, "utf8");
    return {
      synced: true,
      action: "seeded-default",
      reason: "Created default local-edge-sandbox public/amplify_outputs.json.",
    };
  }

  // 4. Placeholder already exists and no live root credentials found
  return {
    synced: false,
    action: "kept-placeholder",
    reason:
      rootInfo.error
        ? `Root amplify_outputs.json invalid (${rootInfo.error}); keeping public/amplify_outputs.json as-is.`
        : "No live root amplify_outputs.json found; keeping public/amplify_outputs.json as-is.",
  };
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const result = syncAmplifyOutputs(rootDir);
  console.log(`[sync-amplify-outputs] ${result.reason}`);
}
