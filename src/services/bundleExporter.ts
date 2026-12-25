import JSZip from "jszip";
import type { AnalysisReport } from "../engine/types";
import { findUnmaskedPii } from "../engine/piiScrubber";

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "contract-drift"
  );
}

/**
 * Unconditionally blocks exporting fixtures or generated suites if plaintext PII remains.
 */
export function assertReportExportSafe(report: AnalysisReport): void {
  const unmasked = [
    ...findUnmaskedPii(report.maskedBaseline),
    ...findUnmaskedPii(report.maskedObserved),
  ];
  if (report.exportLocked || report.piiUnmaskedCount > 0 || unmasked.length > 0) {
    const cats =
      unmasked.length > 0
        ? Array.from(new Set(unmasked.map((h) => h.category))).join(", ")
        : "UNMASKED_PII";
    const count = Math.max(unmasked.length, report.piiUnmaskedCount);
    throw new Error(
      `Export Locked: ${count} unmasked PII field(s) detected (${cats}). Re-enable Auto-Redaction before exporting.`
    );
  }
}

export async function exportRegressionBundleZip(
  title: string,
  report: AnalysisReport
): Promise<{ filename: string; byteLength: number; fileCount: number }> {
  assertReportExportSafe(report);

  const slug = slugify(title);
  const zip = new JSZip();
  const root = zip.folder(`contractdrift-${slug}`);
  if (!root) {
    throw new Error("Unable to initialize ZIP workspace folder.");
  }

  root.file("DRIFT_AUDIT_REPORT.md", report.generated.auditMarkdown);
  root.file("schemas/baseline.schema.json", report.generated.jsonSchema);
  root.file("schemas/observed.schema.json", JSON.stringify(report.observedSchema, null, 2));
  root.file("fixtures/masked-baseline.json", JSON.stringify(report.maskedBaseline, null, 2));
  root.file("fixtures/masked-observed.json", JSON.stringify(report.maskedObserved, null, 2));
  root.file("fixtures/patched-replay.json", JSON.stringify(report.replay.patchedPayload, null, 2));
  root.file("tests/vitest.contract.test.ts", report.generated.vitest);
  root.file("tests/test_contract_drift.py", report.generated.pytest);
  root.file("tests/playwright.contract.spec.ts", report.generated.playwright);
  root.file("scripts/replay-sandbox.mjs", report.generated.replayScript);
  root.file(
    "README.md",
    `# ContractDrift Regression Bundle: ${title}\n\nGenerated locally by ContractDrift Studio (Zero-Knowledge WebWorker).\n\n- Gate Verdict: ${report.gateVerdict} (Severity ${report.severityScore}/100)\n- PII Redacted Before Export: ${report.piiRedactedCount} fields\n- Replay Validation: ${report.replay.passedBefore ? "PASS" : "FAIL"} before adapter -> ${report.replay.passedAfter ? "PASS" : "FAIL"} after adapter\n\n## Quick Run\n\n\`\`\`bash\nnode scripts/replay-sandbox.mjs\n\`\`\`\n`
  );

  const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
  const filename = `contractdrift-${slug}-suite.zip`;

  if (typeof document !== "undefined") {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  return { filename, byteLength: blob.size, fileCount: 11 };
}

export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
