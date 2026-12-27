import { describe, expect, it } from "vitest";

import baseline from "../../scripts/scan-baseline-3.9.5.json";
import {
  checkScan,
  publicVersion,
  scanExitCode,
} from "../../scripts/scan-regression.mjs";

const local = { mode: "local", version: "3.9.5", exitCode: 2 };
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
  it("should recognize the attested release and preserve its public failure", () => {
    expect(baseline.scanner).toBe("@n8n/scan-community-package@1.9.0");
    expect(baseline.report.findings).toHaveLength(33);
    expect(baseline.report.source.gitCommit).toBe(
      "650e00bd81b6e0280acb19c3ea7900c58c8e3752",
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
    report.version = "3.9.6";
    report.findings.reverse();
    for (const item of report.findings) {
      item.file = item.file.replaceAll("/", "\\");
      item.line += 100;
      item.column += 5;
    }
    expect(checkScan(report, { ...local, version: "3.9.6" })).toEqual({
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
    report.message = "ESLint violations found: 3 in the source, 29 in the package";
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
    report.message = "ESLint violations found: 2 in the source, 31 in the package";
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
    expect(result.removed).toHaveLength(30);
    expect(scanExitCode(local, result)).toBe(0);
    const clean = {
      ...report,
      status: "passed",
      message: null,
      check: null,
      findings: [],
    };
    const success = { ...local, exitCode: 0 };
    expect(checkScan(clean, success).removed).toHaveLength(33);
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
    { message: "ESLint violations found: 33 in the package" },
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
    expect(publicVersion({}, "3.9.6")).toBe("3.9.6");
    expect(
      publicVersion({ SCAN_EVENT: "workflow_dispatch", SCAN_INPUT: "3.9.5" }, "3.9.6"),
    ).toBe("3.9.5");
    expect(
      publicVersion(
        { SCAN_EVENT: "push", SCAN_TAG: "n8n-nodes-plug-database@3.9.5" },
        "3.9.6",
      ),
    ).toBe("3.9.5");
    expect(
      publicVersion(
        {
          SCAN_EVENT: "repository_dispatch",
          SCAN_PACKAGE: "n8n-nodes-plug-database",
          SCAN_VERSION: "3.9.5",
        },
        "3.9.6",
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
    expect(() => publicVersion(env, "3.9.6")).toThrow();
  });
});
