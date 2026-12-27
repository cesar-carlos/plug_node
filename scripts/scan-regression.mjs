import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const packageName = "n8n-nodes-plug-database";
export const scanner = "@n8n/scan-community-package@1.9.0";

const reference = JSON.parse(
  readFileSync(new URL("./scan-baseline-3.9.8.json", import.meta.url), "utf8"),
);
// Hash the parsed document so Git checkout line endings do not affect the pin.
assert.equal(
  createHash("sha256").update(JSON.stringify(reference)).digest("hex"),
  "a30985ddf56e4d4363d883ebfe290980d26db4fa884cbec6b577b5e7b2fb5f2a",
  "Unexpected scanner baseline. Review the attested release before changing the pin.",
);
assert.equal(reference.scanner, scanner);
const baseline = reference.report;
export const baselineVersion = baseline.version;

function exactVersion(version) {
  assert(
    typeof version === "string" &&
      /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/u.test(version),
    "Expected an exact package version",
  );
  return version;
}

export function publicVersion(env, workspaceVersion) {
  switch (env.SCAN_EVENT) {
    case "repository_dispatch":
      assert.equal(env.SCAN_PACKAGE, packageName);
      return exactVersion(env.SCAN_VERSION);
    case "push": {
      const prefix = packageName + "@";
      assert(env.SCAN_TAG?.startsWith(prefix), "Unexpected package tag");
      return exactVersion(env.SCAN_TAG.slice(prefix.length));
    }
    case "workflow_dispatch":
      return exactVersion(env.SCAN_INPUT || workspaceVersion);
    case undefined:
      return exactVersion(workspaceVersion);
    default:
      throw new Error("Unexpected scan event");
  }
}

function validateEntry(item) {
  assert(item && ["source", "package"].includes(item.origin), "Invalid finding origin");
  for (const field of ["file", "rule", "message"]) {
    assert(
      typeof item[field] === "string" && item[field].trim(),
      "Invalid finding " + field,
    );
  }
  const parts = item.file.split(/[\\/]/u);
  assert(
    !/[:\x00-\x1f]/u.test(item.file) &&
      parts.every((part) => part && part !== "." && part !== ".."),
    "Invalid relative finding path",
  );
  for (const value of [item.line, item.column]) {
    assert(Number.isSafeInteger(value) && value > 0, "Invalid finding position");
  }
}

function validateReport(report, target) {
  assert.deepEqual(
    Object.keys(report).sort(),
    Object.keys(baseline).sort(),
    "Unexpected scanner report format",
  );
  assert.equal(report.package, packageName);
  assert.equal(report.version, exactVersion(target.version));
  if (target.mode === "local") {
    assert.equal(report.source, null);
    assert.deepEqual(report.skippedChecks, ["provenance", "source"]);
  } else {
    assert.equal(target.mode, "public");
    assert.deepEqual(report.skippedChecks, []);
    assert.match(target.gitCommit, /^[a-f0-9]{40}$/u);
    assert.deepEqual(report.source, {
      owner: "cesar-carlos",
      repo: "plug_node",
      gitCommit: target.gitCommit,
    });
    if (report.version === baseline.version)
      assert.deepEqual(report.source, baseline.source);
  }
  for (const list of [report.findings, report.warnings]) {
    assert(Array.isArray(list), "Missing scanner results");
    for (const item of list) validateEntry(item);
  }

  const counts = ["source", "package"]
    .map((origin) => {
      const count = report.findings.filter((item) => item.origin === origin).length;
      return count ? count + " in the " + origin : null;
    })
    .filter(Boolean);
  const failed = counts.length > 0;
  assert.equal(
    target.exitCode,
    failed ? 2 : 0,
    "Scanner exit code disagrees with findings",
  );
  assert.equal(report.status, failed ? "failed" : "passed");
  assert.equal(report.check, failed ? "eslint" : null);
  assert.equal(
    report.message,
    failed ? "ESLint violations found: " + counts.join(", ") : null,
    "Scanner summary disagrees with findings",
  );
}

function identity({ origin, file, rule, message }) {
  return JSON.stringify([origin, file.replaceAll("\\", "/"), rule, message]);
}

// Consume each match once. A removed finding cannot pay for a different addition.
function difference(items, previous) {
  const counts = new Map();
  for (const item of previous) {
    const key = identity(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return items.filter((item) => {
    const key = identity(item);
    const count = counts.get(key);
    if (!count) return true;
    counts.set(key, count - 1);
    return false;
  });
}

export function checkScan(report, target) {
  validateReport(report, target);
  return {
    added: difference(report.findings, baseline.findings),
    removed: difference(baseline.findings, report.findings),
  };
}

export function scanExitCode(target, comparison) {
  if (target.mode === "public" && target.regressionOnly !== true) return target.exitCode;
  return Number(comparison.added.length > 0);
}

export function publicScanAnnotation(target, comparison, summary) {
  if (target.mode !== "public" || !target.regressionOnly) return;
  if (comparison.added.length)
    return `::error title=New n8n scanner findings::${summary}`;
  if (target.exitCode === 2)
    return `::warning title=Known n8n scanner findings::${summary}`;
}
