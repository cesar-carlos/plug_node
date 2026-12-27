import { describe, expect, it } from "vitest";

import baseline from "../../scripts/scan-baseline-3.9.8.json";
import {
  checkScan,
  publicScanAnnotation,
  publicVersion,
  scanExitCode,
} from "../../scripts/scan-regression.mjs";

const local = { mode: "local", version: "3.9.8", exitCode: 2 };
const published = {
  ...local,
  mode: "public",
  gitCommit: baseline.report.source.gitCommit,
};
const localReport = () => ({
  ...structuredClone(baseline.report),
  source: null,
  skippedChecks: ["provenance", "source"],
});

describe("community scanner regression gate", () => {
  it("should warn on known findings after publication while keeping the strict failure", () => {
    const report = structuredClone(baseline.report);
    const target = { ...published, regressionOnly: true };
    const result = checkScan(report, target);
    expect(scanExitCode(target, result)).toBe(0);
    expect(publicScanAnnotation(target, result, "29 findings")).toBe(
      "::warning title=Known n8n scanner findings::29 findings",
    );
    expect(publicScanAnnotation(published, result, "29 findings")).toBeUndefined();
    expect(scanExitCode(published, result)).toBe(2);
    expect(report.status).toBe("failed");
    expect(target.exitCode).toBe(2);
  });

  it("should fail the published regression check on a replacement or invalid evidence", () => {
    const report = structuredClone(baseline.report);
    const target = { ...published, regressionOnly: true };
    report.findings[0].file = "new-file.json";
    const result = checkScan(report, target);
    expect(result.added).toHaveLength(1);
    expect(result.removed).toHaveLength(1);
    expect(scanExitCode(target, result)).toBe(1);
    expect(publicScanAnnotation(target, result, "1 added")).toBe(
      "::error title=New n8n scanner findings::1 added",
    );
    expect(scanExitCode(published, result)).toBe(2);
    expect(() => checkScan({ ...report, skippedChecks: ["source"] }, target)).toThrow();
    expect(() => checkScan({ ...report, version: "1.0.0" }, target)).toThrow();
    expect(() => checkScan(report, { ...target, exitCode: 1 })).toThrow();
  });

  it("should pass a clean published scan without warning", () => {
    const report = {
      ...baseline.report,
      status: "passed",
      check: null,
      message: null,
      findings: [],
    };
    const target = { ...published, regressionOnly: true, exitCode: 0 };
    const result = checkScan(report, target);
    expect(scanExitCode(target, result)).toBe(0);
    expect(publicScanAnnotation(target, result, "0 findings")).toBeUndefined();
  });

  it("should recognize the attested release and preserve its public failure", () => {
    expect(baseline.scanner).toBe("@n8n/scan-community-package@1.9.0");
    expect(baseline.report.findings).toHaveLength(29);
    expect(baseline.report.source.gitCommit).toBe(
      "281166ed108003e3e8a8d85e477f6235353ae3b5",
    );
    const result = checkScan(baseline.report, published);
    expect(result).toEqual({ added: [], removed: [] });
    expect(scanExitCode(published, result)).toBe(2);
    expect(scanExitCode(local, checkScan(localReport(), local))).toBe(0);
  });

  it("should block an extra copy when a different finding disappears", () => {
    const report = localReport();
    const duplicate = report.findings[4];
    report.findings[5] = { ...duplicate, line: 200 };
    const result = checkScan(report, local);
    expect(result.added).toEqual([report.findings[5]]);
    expect(result.removed).toEqual([baseline.report.findings[5]]);
    expect(scanExitCode(local, result)).toBe(1);
  });

  it("should keep warnings separate from errors", () => {
    const report = localReport();
    const warning = { ...report.findings[0], message: "A warning" };
    expect(checkScan({ ...report, warnings: [warning] }, local)).toEqual({
      added: [],
      removed: [],
    });
  });

  it("should ignore ordering, separators and line or column shifts on a later build", () => {
    const report = localReport();
    report.version = "3.9.9";
    report.findings.reverse();
    for (const item of report.findings) {
      item.file = item.file.replaceAll("/", "\\");
      item.line += 100;
      item.column += 5;
    }
    expect(checkScan(report, { ...local, version: "3.9.9" })).toEqual({
      added: [],
      removed: [],
    });
  });

  it.each([
    { file: "dist/new.js" },
    { rule: "@n8n/community-nodes/new-rule" },
    { message: "changed message" },
  ])("should block a replacement even with a net improvement: %j", (change) => {
    const report = localReport();
    Object.assign(report.findings[4], change);
    report.findings.pop();
    report.message = "ESLint violations found: 3 in the source, 25 in the package";
    const result = checkScan(report, local);
    expect(result.added).toEqual([report.findings[4]]);
    expect(result.removed).toHaveLength(2);
    expect(scanExitCode(local, result)).toBe(1);
  });

  it("should distinguish origin and count repeated occurrences independently", () => {
    const report = localReport();
    const first = report.findings.find(
      (f) => f.origin === "source" && f.file === "package.json",
    )!;
    first.origin = "package";
    report.message = "ESLint violations found: 2 in the source, 27 in the package";
    const result = checkScan(report, local);
    expect(result.added).toHaveLength(1);
    expect(result.added[0].origin).toBe("package");
    expect(result.removed).toMatchObject([{ origin: "source" }]);
  });

  it("should accept genuine removals, including a clean completed scan", () => {
    const report = localReport();
    report.findings = report.findings.filter((f) => f.origin === "source");
    report.message = "ESLint violations found: 3 in the source";
    const result = checkScan(report, local);
    expect(result.removed).toHaveLength(26);
    expect(scanExitCode(local, result)).toBe(0);
    const clean = {
      ...report,
      status: "passed",
      message: null,
      check: null,
      findings: [],
    };
    const success = { ...local, exitCode: 0 };
    expect(checkScan(clean, success).removed).toHaveLength(29);
    expect(() => checkScan(clean, local)).toThrow();
  });

  it.each([
    { package: "other" },
    { version: "3.9.4" },
    { status: "error" },
    { status: "passed" },
    { check: "provenance" },
    { findings: [] },
    { warnings: [{}] },
    { source: baseline.report.source },
    { skippedChecks: [] },
    { message: "ESLint violations found: 29 in the package" },
    { findings: null },
    { incomplete: true },
  ])("should reject inconsistent or incomplete output %j", (patch) => {
    expect(() => checkScan({ ...localReport(), ...patch }, local)).toThrow();
  });

  it.each([
    { origin: "dist" },
    { file: "../outside" },
    { file: "" },
    { file: "/a" },
    { rule: "" },
    { line: 0 },
    { column: 1.25 },
    { message: null },
  ])("should reject malformed entries %j", (patch) => {
    const report = localReport();
    Object.assign(report.findings[0], patch);
    expect(() => checkScan(report, local)).toThrow();
  });

  it("should reject missing provenance, wrong commits and scanner errors", () => {
    expect(() => checkScan(localReport(), published)).toThrow();
    expect(() =>
      checkScan(baseline.report, { ...published, gitCommit: "0".repeat(40) }),
    ).toThrow();
    expect(() => checkScan(localReport(), { ...local, exitCode: 1 })).toThrow();
    expect(() => checkScan(null, local)).toThrow();
  });

  it("should select the exact release from each public event", () => {
    expect(publicVersion({}, "3.9.9")).toBe("3.9.9");
    expect(
      publicVersion({ SCAN_EVENT: "workflow_dispatch", SCAN_INPUT: "3.9.5" }, "3.9.9"),
    ).toBe("3.9.5");
    expect(
      publicVersion(
        { SCAN_EVENT: "push", SCAN_TAG: "n8n-nodes-plug-database@3.9.5" },
        "3.9.9",
      ),
    ).toBe("3.9.5");
    expect(
      publicVersion(
        {
          SCAN_EVENT: "repository_dispatch",
          SCAN_PACKAGE: "n8n-nodes-plug-database",
          SCAN_VERSION: "3.9.5",
        },
        "3.9.9",
      ),
    ).toBe("3.9.5");
  });

  it.each([
    { SCAN_EVENT: "repository_dispatch", SCAN_PACKAGE: "other", SCAN_VERSION: "3.9.5" },
    { SCAN_EVENT: "repository_dispatch", SCAN_PACKAGE: "n8n-nodes-plug-database" },
    { SCAN_EVENT: "push", SCAN_TAG: "other@3.9.5" },
    { SCAN_EVENT: "workflow_dispatch", SCAN_INPUT: "latest" },
    { SCAN_EVENT: "workflow_dispatch", SCAN_INPUT: "^3.9.5" },
    { SCAN_EVENT: "workflow_dispatch", SCAN_INPUT: "3.9.5 --help" },
  ])("should refuse ambiguous public targets %j", (env) => {
    expect(() => publicVersion(env, "3.9.9")).toThrow();
  });
});
