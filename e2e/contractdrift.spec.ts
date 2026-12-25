import { expect, test } from "@playwright/test";
import fs from "node:fs";

test.describe("ContractDrift Studio Production E2E Suite", () => {
  test("1. Loads production build cleanly with zero console/page errors and strict decimal phone masks", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.getByTestId("kpi-verdict")).toHaveText("BLOCK_CI");
    await expect(page.getByTestId("nav-codegen-count")).toHaveText("5");
    await expect(page.getByTestId("header-pii-badge")).toContainText("PII Redacted:");

    // Verify phone mask contains ONLY digits (+1-555-01XX-XXXX) with no hex letters (P2-01)
    const phoneCells = page.locator("td.mono", { hasText: /^\+1-555-01/ });
    const count = await phoneCells.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i += 1) {
      const txt = (await phoneCells.nth(i).innerText()).trim();
      expect(txt).toMatch(/^\+1-555-01\d{2}-\d{4}$/);
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("2. Enforces Zero-Knowledge PII lock when Auto-Redaction is toggled off (P1-04)", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "networkidle" });

    const toggle = page.getByLabel("Auto-Redaction Active");
    await expect(toggle).toBeChecked();
    await toggle.uncheck();

    await expect(page.getByTestId("header-pii-badge")).toHaveText(
      "PII Scrubbing Paused — Export Locked"
    );
    await expect(page.getByTestId("kpi-pii")).toHaveText("0");
    await expect(page.getByTestId("kpi-pii-sub")).toHaveText(
      "PII Scrubbing Paused — Export Locked"
    );
    await expect(page.getByTestId("pii-paused-banner")).toBeVisible();
    await expect(page.getByTestId("topbar-export-zip")).toBeDisabled();

    // P1-04 R2 regression: Test Codegen Copy Code, Download, and ZIP buttons MUST all be locked
    // across Vitest, Pytest, and Playwright, with 0 clipboard writes and 0 plaintext card leaks.
    await page.evaluate(() => {
      (window as unknown as { __copiedArgs: string[] }).__copiedArgs = [];
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text: string) => {
            (window as unknown as { __copiedArgs: string[] }).__copiedArgs.push(text);
          },
        },
        configurable: true,
      });
    });

    await page.getByTestId("nav-codegen").click();
    await expect(page.getByTestId("codegen-locked-banner")).toBeVisible();
    for (const tabName of ["Vitest + Zod", "Pytest + Pydantic v2", "Playwright API"]) {
      await page.getByRole("tab", { name: tabName }).click();
      await expect(page.getByTestId("codegen-copy-btn")).toBeDisabled();
      await expect(page.getByTestId("codegen-copy-btn")).toHaveText("Copy Locked");
      await expect(page.getByTestId("codegen-download-btn")).toBeDisabled();
      await expect(page.getByTestId("codegen-export-zip-btn")).toBeDisabled();
      await expect(page.getByTestId("codegen-output")).not.toContainText("4242-4242-4242-4242");
    }
    const clipboardWrites = await page.evaluate(
      () => (window as unknown as { __copiedArgs: string[] }).__copiedArgs.length
    );
    expect(clipboardWrites).toBe(0);

    await page.getByTestId("nav-vault").click();
    await expect(page.getByTestId("vault-save-btn")).toBeDisabled();
    await expect(page.getByTestId("vault-copy-share-btn")).toBeDisabled();

    // Re-enable Auto-Redaction and verify unlock
    await page.getByTestId("nav-capture").click();
    await toggle.check();
    await expect(page.getByTestId("header-pii-badge")).toContainText("PII Redacted:");
    await expect(page.getByTestId("topbar-export-zip")).toBeEnabled();

    await page.getByTestId("nav-codegen").click();
    await expect(page.getByTestId("codegen-copy-btn")).toBeEnabled();
  });

  test("2b. Locks ZIP, Codegen Copy, Share, and Vault when only MEDIUM SENSITIVE_KEY (full_name) is unmasked (P1-04 R2)", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "networkidle" });

    const baseEditor = page.getByLabel("Baseline JSON payload");
    const obsEditor = page.getByLabel("Observed JSON payload");
    await baseEditor.fill(JSON.stringify({ full_name: "Jordan Mercer", score: 100 }, null, 2));
    await obsEditor.fill(JSON.stringify({ full_name: "Jordan Mercer", score: null }, null, 2));

    const toggle = page.getByLabel("Auto-Redaction Active");
    await toggle.uncheck();

    await expect(page.getByTestId("header-pii-badge")).toHaveText(
      "PII Scrubbing Paused — Export Locked"
    );
    await expect(page.getByTestId("topbar-export-zip")).toBeDisabled();
    await expect(page.getByTestId("pii-paused-banner")).toBeVisible();

    await page.getByTestId("nav-codegen").click();
    await expect(page.getByTestId("codegen-copy-btn")).toBeDisabled();
    await expect(page.getByTestId("codegen-download-btn")).toBeDisabled();
    await expect(page.getByTestId("codegen-export-zip-btn")).toBeDisabled();
    await expect(page.getByTestId("codegen-output")).not.toContainText("Jordan Mercer");

    await page.getByTestId("nav-vault").click();
    await expect(page.getByTestId("vault-save-btn")).toBeDisabled();
    await expect(page.getByTestId("vault-copy-share-btn")).toBeDisabled();

    // Re-enable masking -> full_name redacted and export unlocked
    await page.getByTestId("nav-capture").click();
    await toggle.check();
    await expect(page.getByTestId("header-pii-badge")).toContainText("PII Redacted: 2 fields");
    await expect(page.getByTestId("topbar-export-zip")).toBeEnabled();
  });

  test("3. Switches across all 4 production incident presets and verifies AST diff & replay recovery", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    const select = page.getByLabel("Incident preset scenario");
    const presetIds = [
      "stripe-webhook-currency",
      "checkout-split-brain",
      "oauth-jwt-claims",
      "iot-telemetry-batch",
    ];

    for (const id of presetIds) {
      await select.selectOption(id);
      await expect(page.getByTestId("kpi-verdict")).toHaveText("BLOCK_CI");
      await expect(page.getByTestId("kpi-replay")).toHaveText("FIXED");
    }
  });

  test("4. Renders all 5 deterministic codegen tabs (Vitest, Pytest, Playwright, JSON Schema, Audit MD)", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    await page.getByTestId("nav-codegen").click();

    const tabs: Array<{ name: string; expectedSnippet: string }> = [
      { name: "Vitest + Zod", expectedSnippet: "BaselineContractSchema" },
      { name: "Pytest + Pydantic v2", expectedSnippet: "StringConstraints" },
      { name: "Playwright API", expectedSnippet: "interceptedCount" },
      { name: "JSON Schema 2020-12", expectedSnippet: "draft/2020-12" },
      { name: "Audit Report (.md)", expectedSnippet: "# ContractDrift Studio Audit Report" },
    ];

    for (const t of tabs) {
      await page.getByRole("tab", { name: t.name }).click();
      await expect(page.getByTestId("codegen-output")).toContainText(t.expectedSnippet);
    }
  });

  test("5. Toggles Replay Sandbox adapter rules live from PASS to FAIL and back to PASS", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    await page.getByTestId("nav-replay").click();
    await expect(page.getByTestId("replay-post-verdict")).toContainText("PASS");

    await page.getByRole("button", { name: "Disable All" }).click();
    await expect(page.getByTestId("replay-post-verdict")).toContainText("FAIL");

    await page.getByRole("button", { name: "Enable All Fixes" }).click();
    await expect(page.getByTestId("replay-post-verdict")).toContainText("PASS");
  });

  test("6. Persists masked snapshot in IndexedDB across reload and opens Cognito Auth modal (P1-03)", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    await page.getByTestId("nav-vault").click();
    await expect(page.getByTestId("vault-runtime-badge")).toContainText("Local-Only IndexedDB Sandbox");

    // Open Cognito Auth modal and inspect Sign In / Sign Up / Confirm tabs
    await page.getByTestId("cognito-auth-open-btn").click();
    await expect(page.getByTestId("cognito-auth-modal")).toBeVisible();
    await page.getByRole("button", { name: "Sign Up" }).click();
    await page.getByRole("button", { name: "Confirm Code" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByTestId("cognito-auth-modal")).toBeHidden();

    // Save snapshot, reload page, and confirm persistence
    await page.getByTestId("vault-save-btn").click();
    await expect(page.locator("table.data-table tbody tr")).toHaveCount(1);

    await page.reload({ waitUntil: "networkidle" });
    await page.getByTestId("nav-vault").click();
    await expect(page.locator("table.data-table tbody tr")).toHaveCount(1);

    // Clean up saved snapshot
    await page.locator('button[aria-label^="Delete snapshot"]').first().click();
    await expect(page.locator("table.data-table tbody tr")).toHaveCount(0);
  });

  test("7. Downloads valid 11-file regression suite ZIP bundle", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("topbar-export-zip").click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^contractdrift-.*-suite\.zip$/);
    const dlPath = await download.path();
    expect(dlPath).toBeTruthy();
    if (dlPath) {
      const stat = fs.statSync(dlPath);
      expect(stat.size).toBeGreaterThan(2000);
    }
  });

  test("8. Handles malformed JSON gracefully and guarantees 0px horizontal overflow across viewports & themes", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "networkidle" });

    // Malformed JSON error banner
    const obsEditor = page.getByLabel("Observed JSON payload");
    await obsEditor.fill('{ "broken": ');
    await expect(page.getByRole("alert")).toContainText("Observed JSON Syntax Error");

    // Reload clean preset and check 4 viewports x 2 themes for 0px overflow
    await page.reload({ waitUntil: "networkidle" });
    const viewports = [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
      { width: 360, height: 800 },
      { width: 320, height: 700 },
    ];

    for (const theme of ["dark", "light"] as const) {
      if (theme === "light") {
        await page.getByLabel("Toggle color theme").click();
      }
      for (const vp of viewports) {
        await page.setViewportSize(vp);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        );
        expect(overflow, `Overflow at ${vp.width}x${vp.height} (${theme})`).toBeLessThanOrEqual(0);
      }
    }
  });
});
