# ContractDrift Studio

Zero-knowledge API contract time-machine workbench architected for the **AWS Amplify Gen 2 Free Tier** for the **AWS Builder Center Amplify Your Ideas Hackathon** (`#workplace-efficiency`).

## What Problem It Solves

Silent backend or third-party webhook schema changes (renamed keys, cents-to-decimal shifts, non-null fields turning `null`, scalar-to-array regressions, format violations) routinely pass unit tests and crash production frontends. Sharing raw production payloads with external SaaS tools is blocked by compliance because payloads contain emails, card numbers, phone numbers, bearer tokens, and tax identifiers.

**ContractDrift Studio** captures baseline and drifted JSON payloads inside an isolated browser **WebWorker**, scrubs PII zero-knowledge before any bytes leave local RAM (blocking Copy Code, file downloads, Vault saves, Share URLs, ZIP exports, and cloud writes whenever Auto-Redaction is paused on any detected CRITICAL, HIGH, or MEDIUM PII such as `full_name` or IPv4), infers JSON Schema Draft 2020-12 on both sides, executes an AST state-machine diff, synthesizes deterministic adapter fixes verified live in an in-browser replay sandbox, and exports ready-to-commit regression suites (**Vitest + Zod**, **Pytest + Pydantic v2**, **Playwright API**, **JSON Schema 2020-12**, **Markdown Audit Report**, and a self-validating Node.js `replay-sandbox.mjs`).

## Architecture & AWS Amplify Gen 2 Free Tier Integration

| Layer | Implementation |
| --- | --- |
| Client Edge Compute | Dedicated ES Module WebWorker (`src/engine/drift.worker.ts`) executing Luhn + regex + sensitive-key + decimal-only phone PII redaction, recursive Draft 2020-12 schema inference, AST diff, replay validation, and 5-artifact deterministic codegen (`$0.00` server compute). |
| Zero-Knowledge Guard & Local Vault | Unconditional fail-closed PII verification (`src/engine/piiScrubber.ts`, `src/services/vaultAdapter.ts`, `src/services/bundleExporter.ts`, `src/components/CodegenView.tsx`) blocking Copy Code, file downloads, IndexedDB persistence, URL-hash sharing, ZIP exports, and cloud writes whenever any CRITICAL/HIGH/MEDIUM unmasked PII remains. |
| AWS Amplify Gen 2 Auth + Data | Unified TypeScript backend: `amplify/auth/resource.ts` (Cognito Email Auth wired to in-app Sign In / Sign Up / Confirm Code modal), `amplify/data/resource.ts` (AppSync + DynamoDB `ContractSnapshot` `create`/`list`/`delete` operations with remote-delete failure propagation and local retention on error; standalone `update` and single-item `get` are intentionally out of scope), `amplify/backend.ts`, `amplify.yml` (`--outputs-out-dir public`), tracked `public/amplify_outputs.example.json`, and `scripts/sync-amplify-outputs.mjs`. |

## Prerequisites (Local & CI Verification)

- **Node.js 20+** and **npm 10+**
- **Playwright Chromium** (`npx playwright install chromium`) for `npm run test:e2e`
- **Python 3.11+ with `pytest` and `pydantic` v2** (or **`uv`** installed on `PATH`, used automatically as fallback by `tests/generated-execution.test.ts` to execute generated Pytest + Pydantic v2 suites)

## Run & Verify Locally (Zero AWS Account Required)

`public/amplify_outputs.json` is excluded from Git (`.gitignore`) so live credentials are never committed. The tracked `public/amplify_outputs.example.json` sample is automatically copied to `public/amplify_outputs.json` by `scripts/sync-amplify-outputs.mjs` during `predev`, `prebuild`, `prepreview`, `pretest:unit`, and `pretest:e2e` on clean Git clones, while preserving any existing live `public/amplify_outputs.json` (never overwritten by stale root files).

```bash
npm ci
npx playwright install chromium
npm run typecheck
npm run test:unit
npm run build
npm run test:e2e
npm run dev
```

- `npm run test:unit` runs all engine, full-tier PII lock (`CRITICAL`/`HIGH`/`MEDIUM`), cloud delete failure retention, Amplify output sync/protection, and **real subprocess execution tests** for generated `replay-sandbox.mjs` (Node.js), `Vitest + Zod`, and `Pytest + Pydantic v2` across all 4 production presets plus format-only drift cases.
- `npm run test:e2e` runs the full `9`-scenario Playwright E2E suite (`e2e/contractdrift.spec.ts`) against the production `dist/` build with `0` console/404/page errors.
- Open `http://127.0.0.1:5173` during development. All 4 production incident presets, WebWorker schema inference, PII redaction, replay sandbox, IndexedDB vault, and 11-file ZIP export run 100% locally with zero backend cost.

## Pre-Deployment AWS Agent Toolkit & Amplify Gen 2 Deployment ($0.00 Free Tier)

Local development and automated verification above run without local AWS CLI credentials. Before deploying to AWS Amplify Hosting and submitting to the hackathon:

1. **Install and apply the AWS Agent Toolkit Amplify skill (AWS CLI 2.43.0+):**

```bash
aws --version
aws agent-toolkit add-skill --skill-name aws-amplify
```

Capture terminal evidence of both skill installation and actual application during cloud setup/build before final submission.

2. **Attach an Amplify Gen 2 sandbox locally (writes outputs directly to `public/`):**

```bash
npm run amplify:sandbox
# Runs: npx ampx sandbox --outputs-out-dir public
```

3. **Deploy via AWS Amplify Hosting (GitHub CI/CD):**

Connect the public GitHub repository in AWS Amplify Hosting. `amplify.yml` runs `npm ci` and `npx ampx pipeline-deploy --branch $AWS_BRANCH --app-id $AWS_APP_ID --outputs-out-dir public` during the backend phase, followed by `npm run typecheck`, `npm run test:unit`, and `npm run build` (including `prebuild` `scripts/sync-amplify-outputs.mjs`, which preserves the live `public/amplify_outputs.json`) during the frontend phase. Deployed users immediately get zero-login-wall local access plus optional Cognito sign-in for AppSync + DynamoDB `create`/`list`/`delete` team snapshot sync.

## License

MIT License (OSI-approved). See [LICENSE](./LICENSE).
