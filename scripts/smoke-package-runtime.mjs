import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const directory = path.resolve(process.argv[2]);
const require = createRequire(path.join(directory, "package.json"));
const packageRoot = path.join(directory, "node_modules/n8n-nodes-plug-database");
const manifest = JSON.parse(readFileSync(path.join(packageRoot, "package.json"), "utf8"));
for (const file of [...manifest.n8n.nodes, ...manifest.n8n.credentials]) {
  const exports = require(path.join(packageRoot, file));
  const constructors = Object.values(exports).filter(
    (value) => typeof value === "function",
  );
  assert.equal(constructors.length, 1, `${file}: exported class`);
  const instance = new constructors[0]();
  assert.ok(instance.name || instance.description?.name, `${file}: n8n metadata`);
  if (manifest.n8n.nodes.includes(file)) {
    assert.equal(
      instance.description.usableAsTool,
      instance.description.name === "plugDatabase" ? true : undefined,
      `${file}: unexpected AI tool exposure`,
    );
  }
}
assert.equal(manifest.n8n.nodes.length, 5);
assert.equal(manifest.n8n.credentials.length, 7);
const shared = path.join(packageRoot, "dist/generated/shared");
const tools = require.resolve(path.join(shared, "n8n/plugToolsExecution.js"));
assert.equal(require.cache[tools], undefined, "Tools loaded during node discovery");
const { executePlugClientNode } = require(
  path.join(shared, "n8n/plugClientExecution.js"),
);
const [transformed] = await executePlugClientNode(
  {
    getInputData: () => [{ json: { n: 1 } }, { json: { n: 2 } }],
    getNodeParameter: (key, index, fallback) =>
      ({ resource: "tools", operation: "transformJson", jsonataExpression: "n + 1" })[
        key
      ] ?? fallback,
    continueOnFail: () => false,
  },
  {},
);
assert.deepEqual(
  transformed.map((item) => item.json.result),
  [2, 3],
);
assert.ok(require.cache[tools], "Tools missing after first execution");
assert.equal(manifest.dependencies.zod4, "npm:zod@4.6.7");
assert.equal(manifest.dependencies.zod, "3.25.76");
assert.equal(manifest.dependencies.jose, undefined);
const { decodeJwtUnsafe } = require(
  path.join(packageRoot, "dist/generated/shared/tools/security.js"),
);
const payload = { label: "São Paulo" };
const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
assert.deepEqual(decodeJwtUnsafe(`e30.${encoded}.`), { header: {}, payload });
const { sleepMs } = require(
  path.join(packageRoot, "dist/generated/shared/n8n/plugTransientRetry.js"),
);
await sleepMs(1);
const { NodeOperationError } = require("n8n-workflow");
const { toNodeExecutionError } = require(
  path.join(packageRoot, "dist/generated/shared/n8n/nodeExecutionError.js"),
);
const node = {
  id: "compatibility-smoke",
  name: "Plug",
  type: "plugDatabase",
  typeVersion: 2,
  position: [0, 0],
  parameters: {},
};
const wrapped = toNodeExecutionError(node, new Error("Smoke error"), 2);
assert.ok(wrapped instanceof NodeOperationError);
assert.equal(wrapped.message, "Smoke error");
assert.equal(wrapped.context.itemIndex, 2);
assert.equal(toNodeExecutionError(node, wrapped), wrapped);
const { numberToWordsValue } = require(
  path.join(packageRoot, "dist/generated/shared/tools/dateValue.js"),
);
assert.equal(await numberToWordsValue(1001, "pt-BR"), "Mil E Um");
for (const name of ["@n8n/node-cli", "@typescript/native", "vitest"]) {
  assert.throws(() => require.resolve(name), { code: "MODULE_NOT_FOUND" });
}

if (process.argv.includes("--native")) {
  const sharp = require("sharp");
  const image = await sharp({
    create: { width: 32, height: 32, channels: 3, background: "white" },
  })
    .resize(16, 16)
    .png()
    .toBuffer();
  assert.equal((await sharp(image).metadata()).width, 16);
  const pdfTools = require(path.join(packageRoot, "dist/generated/shared/tools/pdf.js"));
  const documents = require(
    path.join(packageRoot, "dist/generated/shared/tools/documents.js"),
  );
  const renderer = pdfTools.createPlaywrightHtmlToPdfRenderer();
  try {
    const buffer = await renderer.render({
      html: "<!doctype html><html><body>Plug runtime smoke</body></html>",
      browser: pdfTools.resolvePdfBrowserLaunchOptions({
        channel: "auto",
        timeoutMs: 30_000,
      }),
      pdf: pdfTools.resolvePdfRenderOptions({}),
    });
    assert.equal(buffer.subarray(0, 4).toString(), "%PDF");
    assert.match((await documents.extractPdfText(buffer)).text, /Plug runtime smoke/u);
  } finally {
    await renderer.close();
  }
}
console.log(
  `Loaded five nodes and seven credentials${process.argv.includes("--native") ? "; sharp, Chromium and PDF extraction passed" : ""}.`,
);
