import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  baselineVersion,
  checkScan,
  packageName,
  publicScanAnnotation,
  publicVersion,
  scanExitCode,
  scanner,
} from "./scan-regression.mjs";

const [mode, ...options] = process.argv.slice(2);
assert(["local", "public"].includes(mode), "Expected local or public scan");
if (options.length) {
  assert.equal(mode, "public");
  assert.deepEqual(options, ["--regression"], "Unexpected scan arguments");
}
const regressionOnly = mode === "local" || options.includes("--regression");
assert(
  process.env.npm_execpath,
  "Run through npm run scan:regression or npm run scan:public",
);
const folder = "./packages/" + packageName;
const manifest = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
assert.equal(manifest.name, packageName);
const isPublic = mode === "public";
const version = publicVersion(isPublic ? process.env : {}, manifest.version);
const spec = packageName + "@" + version;
const logs = "tmp/e2e-logs";
mkdirSync(logs, { recursive: true });
const directory = mkdtempSync(join(logs, "scan-" + mode + "-"));
const output = join(directory, "report.json");

console.log(`Scanning ${spec} (${mode}) with ${scanner}. Report: ${output}`);
const result = spawnSync(
  process.execPath,
  [
    process.env.npm_execpath,
    "exec",
    "--yes",
    "--package=" + scanner,
    // Scanner 1.9.0 reads the old array shape of npm pack --dry-run --json.
    ...(isPublic ? [] : ["--package=npm@11.6.2"]),
    "--",
    "scan-community-package",
    isPublic ? spec : folder,
    "--output",
    output,
  ],
  { stdio: "inherit" },
);
if (result.error) throw result.error;
const exitCode = result.status;
assert(
  exitCode === 0 || exitCode === 2,
  "Scanner did not complete (exit " + (exitCode ?? result.signal) + ")",
);

async function publishedCommit() {
  const response = await fetch(`https://registry.npmjs.org/${packageName}/${version}`, {
    signal: AbortSignal.timeout(15000),
  });
  assert(response.ok, "Missing npm release metadata for " + spec);
  const metadata = await response.json();
  assert.equal(metadata.name, packageName);
  assert.equal(metadata.version, version);
  return metadata.gitHead;
}

try {
  const report = JSON.parse(readFileSync(output, "utf8"));
  const target = {
    mode,
    regressionOnly,
    version,
    exitCode,
    gitCommit: isPublic ? await publishedCommit() : undefined,
  };
  const comparison = checkScan(report, target);
  const resultCode = scanExitCode(target, comparison);
  writeFileSync(
    join(directory, "comparison.json"),
    JSON.stringify(
      { scanner, baselineVersion, ...target, ...comparison, resultCode },
      null,
      2,
    ) + "\n",
  );
  const status = `${spec} (${mode}) — scanner ${report.status} (exit ${exitCode}), ${report.findings.length} findings, ${comparison.added.length} added, ${comparison.removed.length} removed since ${baselineVersion}.`;
  const summary = regressionOnly
    ? `${status} Self-hosted regression check ${resultCode ? "failed" : "passed"}.`
    : status;
  console.log(summary);
  const annotation = publicScanAnnotation(target, comparison, summary);
  if (annotation) console.log(annotation);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "\n");
  for (const entry of comparison.added)
    console.error("New scanner finding", JSON.stringify(entry));
  process.exitCode = resultCode;
} catch (error) {
  console.error("Could not validate scanner evidence", error);
  process.exitCode = regressionOnly ? 1 : exitCode || 1;
}
