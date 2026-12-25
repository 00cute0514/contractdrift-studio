import { describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runAnalysisSync } from "../src/engine/analyze";
import { SCENARIO_PRESETS } from "../src/engine/presets";

const REPO_ROOT = path.resolve(process.cwd());

describe("Generated Artifact Real Execution Regression Suite (P1-05)", () => {
  it(
    "executes generated replay-sandbox.mjs (Node), Vitest+Zod, and Pytest+Pydantic for all 4 presets + format-only drifts",
    () => {
      // Place Vitest temp folder inside repo/.tmp-codegen-check so node_modules resolution (zod/vitest) works cleanly
      const vitestTmpDir = fs.mkdtempSync(path.join(REPO_ROOT, ".tmp-codegen-check-"));
      const osTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cdrift-exec-"));

      const formatOnlyCases = [
        {
          id: "format-only-ipv4-date",
          title: "Format Drift IPv4 Date UUID Email",
          endpointSignature: "/api/v1/network/audit",
          httpMethod: "POST" as const,
          baseline: {
            request_id: "550e8400-e29b-41d4-a716-446655440000",
            audit_date: "2026-12-25",
            edge_ip: "192.0.2.15",
            contact_email: "redacted.11223344@masked.invalid",
          },
          observed: {
            request_id: "not-a-uuid",
            audit_date: "25/12/2026",
            edge_ip: "999.999.1.1",
            contact_email: "invalid-email-format",
          },
        },
      ];

      const allCases = [...SCENARIO_PRESETS, ...formatOnlyCases];

      try {
        const vitestFiles: string[] = [];
        const pytestFiles: string[] = [];

        for (const preset of allCases) {
          const outcome = runAnalysisSync({
            title: preset.title,
            endpointSignature: preset.endpointSignature,
            httpMethod: preset.httpMethod,
            baselineText: JSON.stringify(preset.baseline),
            observedText: JSON.stringify(preset.observed),
            maskMode: "format-preserving",
            enablePiiMasking: true,
          });

          expect(outcome.ok, `Analysis failed for ${preset.id}`).toBe(true);
          if (!outcome.ok) continue;

          // 1) Real Node.js execution of replay-sandbox.mjs
          const replayPath = path.join(osTmpDir, `${preset.id}.replay-sandbox.mjs`);
          fs.writeFileSync(replayPath, outcome.generated.replayScript, "utf8");
          const nodeStdout = execFileSync(process.execPath, [replayPath], {
            encoding: "utf8",
            timeout: 15_000,
          });
          const replayOut = JSON.parse(nodeStdout) as {
            beforeViolations: number;
            afterViolations: number;
            status: string;
          };
          expect(replayOut.beforeViolations, `[${preset.id}] pre-patch violations`).toBeGreaterThan(0);
          expect(replayOut.afterViolations, `[${preset.id}] post-patch violations`).toBe(0);
          expect(replayOut.status, `[${preset.id}] replay status`).toBe("PASS");

          // Prepare Vitest + Zod file and Pytest + Pydantic file
          const vitestPath = path.join(vitestTmpDir, `${preset.id}.contract.test.ts`);
          fs.writeFileSync(vitestPath, outcome.generated.vitest, "utf8");
          vitestFiles.push(vitestPath);

          const pyPath = path.join(osTmpDir, `test_${preset.id.replace(/[^a-z0-9]/gi, "_")}.py`);
          fs.writeFileSync(pyPath, outcome.generated.pytest, "utf8");
          pytestFiles.push(pyPath);
        }

        // 2) Real Vitest + Zod execution across all generated suites in one invocation
        const tmpVitestConfig = path.join(vitestTmpDir, "vitest.tmp.config.mjs");
        fs.writeFileSync(
          tmpVitestConfig,
          `export default { test: { environment: "node", include: ["**/*.test.ts"] } };\n`,
          "utf8"
        );
        const vitestCli = path.join(REPO_ROOT, "node_modules", "vitest", "vitest.mjs");
        const vRes = spawnSync(
          process.execPath,
          [vitestCli, "run", "--root", vitestTmpDir, "--config", tmpVitestConfig],
          {
            cwd: REPO_ROOT,
            encoding: "utf8",
            timeout: 45_000,
          }
        );
        expect(vRes.status, `Vitest failed:\n${vRes.stdout}\n${vRes.stderr}`).toBe(0);
        expect(vRes.stdout).toContain("5 passed");

        // 3) Real Pytest + Pydantic v2 execution across all generated suites in one invocation
        const directCheck = spawnSync("python", ["-c", "import pytest, pydantic"], {
          encoding: "utf8",
          timeout: 10_000,
        });
        const pRes =
          directCheck.status === 0
            ? spawnSync("python", ["-m", "pytest", "-q", ...pytestFiles], {
                encoding: "utf8",
                timeout: 45_000,
              })
            : spawnSync(
                "uv",
                ["run", "--with", "pytest", "--with", "pydantic", "pytest", "-q", ...pytestFiles],
                {
                  encoding: "utf8",
                  timeout: 60_000,
                }
              );
        expect(pRes.status, `Pytest failed:\n${pRes.stdout}\n${pRes.stderr}`).toBe(0);
      } finally {
        fs.rmSync(vitestTmpDir, { recursive: true, force: true });
        fs.rmSync(osTmpDir, { recursive: true, force: true });
      }
    },
    90_000
  );
});
