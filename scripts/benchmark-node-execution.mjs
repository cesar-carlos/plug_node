import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { cpus } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(import.meta.url);
const median = (values) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const batches = 7;
const pairs = { cold: 7, items: 3 };

function compare(base, candidate) {
  assert.notEqual(base, candidate);
  const results = {};
  const samples = {};
  for (const [scenario, count] of Object.entries(pairs)) {
    const runs = { base: [], candidate: [] };
    for (let i = 0; i < count; i++) {
      for (const key of i % 2 ? ["candidate", "base"] : ["base", "candidate"]) {
        const output = execFileSync(
          process.execPath,
          [script, "--worker", scenario, key === "base" ? base : candidate],
          {
            encoding: "utf8",
            env: { ...process.env, PLUG_MAX_PARALLEL_INPUT_ITEMS: "8" },
          },
        );
        runs[key].push(JSON.parse(output));
      }
    }
    samples[scenario] = runs;
    for (const name of Object.keys(runs.base[0])) {
      const before = median(runs.base.map((r) => r[name]));
      const after = median(runs.candidate.map((r) => r[name]));
      results[name] = { before, after };
    }
  }
  return {
    node: process.version,
    platform: process.platform,
    cpu: cpus()[0].model,
    pairs,
    batches,
    warmupBatches: 1,
    results,
    samples,
  };
}

const input = (params, items) => ({
  getInputData: () => items,
  getNodeParameter: (key, index, fallback) => params[key] ?? fallback,
  continueOnFail: () => false,
});

async function cold(req) {
  req("n8n-workflow");
  const rss = process.memoryUsage().rss;
  const start = performance.now();
  const { PlugDatabase } = req("./nodes/PlugDatabase/PlugDatabase.node.js");
  const node = new PlugDatabase();
  const loaded = performance.now();
  const rssMiB = (process.memoryUsage().rss - rss) / 1048576;
  assert.equal(node.description.name, "plugDatabase");
  const { PlugMcpServer } = req("./nodes/PlugMcpServer/PlugMcpServer.node.js");
  assert.ok(new PlugMcpServer().description.name);
  const { executePlugClientNode } = req("./generated/shared/n8n/plugClientExecution.js");
  const ctx = input(
    { resource: "tools", operation: "normalizeText", text: "  ação  ágil " },
    [{ json: {} }],
  );
  const startTool = performance.now();
  const [[item]] = await executePlugClientNode(ctx, {});
  const end = performance.now();
  assert.equal(item.json.result, "acao agil");
  return {
    coldMs: loaded - start,
    rssMiB,
    firstToolMs: end - startTool,
    clientMcpAndToolMs: end - start,
  };
}

async function items(req) {
  const { executePlugToolsUtilityNode } = req(
    "./generated/shared/n8n/plugToolsUtilityExecution.js",
  );
  const { validateGuidedSql } = req("./generated/shared/n8n/plugSqlGuidedCommands.js");
  const { resolvePlugSqlInputItemParallelism: parallel } = req(
    "./generated/shared/n8n/plugInputItemParallelism.js",
  );
  const { buildNodeOutputItems: output } = req("./generated/shared/output/nodeOutput.js");
  const results = {};
  async function measure(name, run) {
    const samples = [];
    await run();
    for (let i = 0; i < batches; i++) {
      const start = performance.now();
      await run();
      samples.push(performance.now() - start);
    }
    results[name] = median(samples);
  }
  const rows = Array.from({ length: 1000 }, (_, n) => ({
    json: {
      n,
      d: n % 2 ? "invalid" : "2024-02-29",
      rows: [{ amount: n }, { amount: 2 }],
    },
  }));
  const jsonSchema = JSON.stringify({
    $id: "urn:example:review",
    type: "object",
    properties: {
      n: { type: "integer", minimum: 0 },
      d: { type: "string", format: "date" },
    },
    required: ["n", "d"],
    additionalProperties: false,
  });
  const validation = input({ jsonSchema }, rows.slice(0, 50));
  const read = validation.getNodeParameter;
  validation.getNodeParameter = (key, i, d) =>
    key === "json" ? JSON.stringify({ n: i, d: rows[i].json.d }) : read(key, i, d);
  await measure("schema50Ms", async () => {
    const [items] = await executePlugToolsUtilityNode(
      validation,
      {},
      "validateJsonSchema",
    );
    assert.equal(items.length, 50);
    items.forEach(({ json: { result } }, i) => {
      assert.equal(result.valid, i % 2 === 0);
      assert.equal(result.errors[0]?.keyword, i % 2 ? "format" : undefined);
    });
  });
  const transform = input({ jsonataExpression: "$sum(rows.amount)" }, rows);
  await measure("jsonata1000Ms", async () => {
    const [items] = await executePlugToolsUtilityNode(transform, {}, "transformJson");
    assert.equal(items.length, rows.length);
    items.forEach(({ json }, i) => assert.equal(json.result, i + 2));
  });
  const sql =
    "SELECT " +
    Array.from(
      { length: 128 },
      (_, i) =>
        "CASE WHEN a=" + i + " THEN 'abc' ELSE 'def' END AS f" + i + " /* note */",
    ).join(", ") +
    " FROM sample WHERE id=:id";
  const params = { id: 1 };
  const options = { fieldLabel: "SQL", requireWhereForUpdateDelete: true };
  for (const [name, query, count] of [
    ["complex1000Ms", sql, 1000],
    ["short10000Ms", "SELECT name FROM sample WHERE id=:id", 10000],
  ]) {
    await measure(name, () => {
      for (let i = 0; i < count; i++) validateGuidedSql(query, params, options);
    });
  }
  for (const limit of [1, 4]) {
    const context = input(
      {
        operation: "executeSql",
        inputMode: "guided",
        sql: "SELECT 1 /*" + "x".repeat(8192) + "*/",
        sqlOptions: { maxParallelInputItems: limit },
      },
      rows,
    );
    const name = "parallel" + limit + "Ms";
    await measure(name, () => {
      for (let iteration = 0; iteration < 10; iteration++)
        assert.equal(parallel(context, rows), limit);
    });
    results[name] /= 10;
  }
  const result = {
    channel: "socket",
    socketMode: "relay",
    agentId: "fixture",
    requestId: "request",
    conversationId: "conversation",
    notification: false,
    metrics: { streamChunks: 512 },
    executionMetrics: { attemptCount: 1, serverTimings: { totalMs: 1 } },
    chunkPayloads: Array.from({ length: 512 }, (_, i) => ({ rows: [{ n: i }] })),
  };
  for (const meta of [true, false]) {
    const check = output(result, "chunkItems", meta);
    check.forEach((item, i) => {
      assert.equal(item.chunk, result.chunkPayloads[i]);
      assert.equal(item.__plug?.chunkIndex, meta ? i : undefined);
    });
    await measure(meta ? "chunksWithMetaMs" : "chunksWithoutMetaMs", () => {
      let count = 0;
      for (let i = 0; i < 200; i++) count += output(result, "chunkItems", meta).length;
      assert.equal(count, 102400);
    });
  }
  return results;
}

if (process.argv[2] === "--worker") {
  const req = createRequire(resolve(process.argv[4], "benchmark.cjs"));
  console.log(JSON.stringify(await (process.argv[3] === "cold" ? cold : items)(req)));
} else {
  assert.ok(process.argv[2], "Pass a saved baseline dist directory");
  console.log(
    JSON.stringify(
      compare(resolve(process.argv[2]), resolve("packages/n8n-nodes-plug-database/dist")),
      null,
      2,
    ),
  );
}
