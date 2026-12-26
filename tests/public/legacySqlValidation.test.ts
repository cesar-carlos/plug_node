import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it, vi } from "vitest";
import { parseAdvancedJsonRpcCommand } from "../../packages/n8n-nodes-plug-database/generated/shared/n8n/plugAdvancedJsonRpcValidation";
import { executePlugClientNode } from "../../packages/n8n-nodes-plug-database/generated/shared/n8n/plugClientExecution";
import { buildBuiltCommandRequest } from "../../packages/n8n-nodes-plug-database/generated/shared/n8n/plugCommandRequestBuilder";
import { createMockExecuteContext } from "../helpers/mockExecuteFunctions";

const credentials = {
  user: "fixture@example.com",
  password: "fixture",
  agentId: "fixture-agent",
  clientToken: "fixture-token",
  baseUrl: "https://hub.example.com",
};

const sql = "SELECT 1";
const build = (parameters: Record<string, unknown>, channel = "rest") =>
  buildBuiltCommandRequest(
    createMockExecuteContext({
      credentials,
      parameters: { channel, ...parameters },
      responses: [],
      nodeTypeVersion: 2,
    }),
    0,
    credentials,
    { supportsSocket: true },
  );

describe("legacy bridge ingress", () => {
  it.each(["rest", "socket"])(
    "should preserve an explicit cancel token on %s without a credential override",
    (channel) => {
      const params = { execution_id: "x", client_token: "explicit-fixture" };
      const parameters = {
        channel,
        operation: "cancelSql",
        inputMode: "advanced",
        advancedCommandJson: JSON.stringify({ method: "sql.cancel", params }),
      };
      const defaults = { ...credentials, clientToken: undefined };
      const context = createMockExecuteContext({
        parameters,
        credentials: defaults,
        responses: [],
        nodeTypeVersion: 2,
      });
      const command = buildBuiltCommandRequest(context, 0, defaults, {
        supportsSocket: true,
      }).command;
      expect(JSON.parse(JSON.stringify(command))).toMatchObject({ params });
      expect(build(parameters, channel).command).toMatchObject({
        params: { ...params, client_token: credentials.clientToken },
      });
    },
  );
  it("should trim outer trace whitespace like the Hub without modifying other fields", () => {
    const traceparent = "00-" + "a".repeat(32) + "-" + "b".repeat(16) + "-01";
    const meta = {
      traceparent: " " + traceparent + "\n",
      tracestate: " vendor=one ",
      extension: " kept ",
    };
    const expected = { traceparent, tracestate: "vendor=one", extension: " kept " };
    expect(parseAdvancedJsonRpcCommand({ method: "rpc.discover", meta })).toMatchObject({
      meta: expected,
    });
    expect(
      build({
        operation: "discoverRpc",
        discoverOptions: { metaJson: JSON.stringify(meta) },
      }).command,
    ).toMatchObject({ meta: expected });
  });
  it.each(["rest", "socket"])(
    "should reject incompatible options before %s dispatch",
    (channel) => {
      for (const pagination of [{ page: 1, page_size: 1 }, { cursor: "next" }]) {
        const options = { multi_result: true, ...pagination };
        expect(() =>
          build(
            {
              operation: "executeSql",
              sql,
              sqlOptions: {
                multiResult: true,
                page: pagination.page,
                pageSize: pagination.page_size,
                cursor: pagination.cursor,
              },
            },
            channel,
          ),
        ).toThrow(/multi.result/i);
        expect(() =>
          build(
            {
              operation: "executeSql",
              inputMode: "advanced",
              advancedCommandJson: JSON.stringify({
                method: "sql.execute",
                params: { sql, options },
              }),
            },
            channel,
          ),
        ).toThrow("multi_result");
      }
    },
  );
  it.each(["rest", "socket"])(
    "should validate final metadata and timeout on %s",
    (channel) => {
      for (const inputMode of ["guided", "advanced"]) {
        const params = {
          operation: "discoverRpc",
          inputMode,
          advancedCommandJson: JSON.stringify({ method: "rpc.discover" }),
        };
        expect(() =>
          build({ ...params, discoverOptions: { timeoutMs: 1.5 } }, channel),
        ).toThrow(/timeout/i);
        expect(() =>
          build(
            {
              ...params,
              discoverOptions: { metaJson: JSON.stringify({ traceparent: "bad" }) },
            },
            channel,
          ),
        ).toThrow("traceparent");
        expect(
          build(
            {
              ...params,
              discoverOptions: {
                timeoutMs: 3000,
                metaJson: JSON.stringify({ tracestate: "a=ok" }),
              },
            },
            channel,
          ).command,
        ).toMatchObject({ meta: { tracestate: "a=ok" } });
      }
    },
  );
  it.each([
    { trace_id: " " },
    { trace_id: 1 },
    { timestamp: "bad" },
    { outbound_compression: "br" },
    { traceparent: "bad" },
    { tracestate: "no-equals" },
    { tracestate: "a=" + "x".repeat(257) },
    { tracestate: "a=\u0001" },
    { tracestate: Array(33).fill("a=1").join(",") },
    { tracestate: "A=1" },
    { tracestate: "a=" + "a".repeat(256) + ",b=" + "b".repeat(252) },
  ])("should reject malformed RPC meta %j", (meta) => {
    expect(() => parseAdvancedJsonRpcCommand({ method: "rpc.discover", meta })).toThrow(
      Object.keys(meta)[0],
    );
  });
  it("should retain extensions and valid trace context and reject empty ids", () => {
    const meta = {
      traceparent: "00-" + "A".repeat(32) + "-" + "b".repeat(16) + "-01",
      tracestate: "a@b=1, c=value=ok",
      timestamp: "2026-01-02T03:04:05+03:00",
      outbound_compression: "gzip",
      extension: "kept",
    };
    for (const id of [0, null, "x"])
      expect(
        parseAdvancedJsonRpcCommand({ method: "rpc.discover", meta, id }),
      ).toMatchObject({ id, meta });
    expect(() => parseAdvancedJsonRpcCommand({ method: "rpc.discover", id: "" })).toThrow(
      "id",
    );
  });
  it("should count UTF-8 SQL and serialized parameter bytes per command", () => {
    const text = "é".repeat(524288);
    const named = { x: "x".repeat(2097152 - 8) };
    const query = { sql: text, params: named };
    for (const command of [
      (item: unknown) => ({ method: "sql.execute", params: item }),
      (item: unknown) => ({ method: "sql.executeBatch", params: { commands: [item] } }),
    ]) {
      expect(() => parseAdvancedJsonRpcCommand(command(query))).not.toThrow();
      expect(() =>
        parseAdvancedJsonRpcCommand(command({ ...query, sql: text + "x" })),
      ).toThrow(/sql.*bytes/i);
      expect(() =>
        parseAdvancedJsonRpcCommand(command({ sql, params: { x: named.x + "x" } })),
      ).toThrow(/params.*bytes/i);
    }
    expect(() =>
      build({
        operation: "executeSql",
        sql,
        namedParamsJson: JSON.stringify({ x: named.x + "x" }),
      }),
    ).toThrow(/params.*bytes/i);
    expect(() =>
      build(
        {
          operation: "executeBatch",
          batchCommandsJson: JSON.stringify([{ sql: text + "x" }]),
        },
        "socket",
      ),
    ).toThrow(/sql.*bytes/i);
  });
  it("should validate discovery and credential carrier sizes after defaults", () => {
    const params = { x: "x".repeat(65536 - 8) };
    expect(() =>
      parseAdvancedJsonRpcCommand({
        method: "rpc.discover",
        params: { x: params.x + "x" },
      }),
    ).toThrow(/bytes/i);
    expect(() =>
      parseAdvancedJsonRpcCommand({ method: "rpc.discover", params }),
    ).not.toThrow();
    expect(() =>
      build({
        operation: "discoverRpc",
        discoverParamsJson: JSON.stringify({ x: params.x + "x" }),
      }),
    ).toThrow(/bytes/i);
    expect(() =>
      build({ operation: "getAgentProfile", clientToken: "x".repeat(65536) }),
    ).toThrow(/bytes/i);
  });
  it("should include the injected credential and optional fields in the bulk byte budget", () => {
    const params = {
      table: "fixture",
      columns: [{ name: "v", type: "text" }],
      rows: [[""]],
      database: "db",
    };
    params.rows[0][0] = "x".repeat(
      10 * 1024 * 1024 - Buffer.byteLength(JSON.stringify(params)),
    );
    expect(() =>
      parseAdvancedJsonRpcCommand({
        method: "sql.bulkInsert",
        params: { ...params, options: { timeout_ms: 5 } },
      }),
    ).toThrow(/bytes/i);
    expect(() =>
      build({
        operation: "bulkInsertSql",
        inputMode: "advanced",
        advancedCommandJson: JSON.stringify({ method: "sql.bulkInsert", params }),
      }),
    ).toThrow(/bytes/i);
  });
  it("should leave configured bulk row limits above the guided default to the Hub", () => {
    const params = {
      table: "fixture",
      columns: [{ name: "v", type: "text" }],
      rows: Array.from({ length: 50001 }, () => ["x"]),
    };
    expect(() =>
      build({
        operation: "bulkInsertSql",
        inputMode: "advanced",
        advancedCommandJson: JSON.stringify({ method: "sql.bulkInsert", params }),
      }),
    ).not.toThrow();
    expect(() =>
      build({
        operation: "bulkInsertSql",
        bulkInsertTable: params.table,
        bulkInsertColumnsJson: JSON.stringify(params.columns),
        bulkInsertRowsJson: JSON.stringify(params.rows),
      }),
    ).toThrow(/split into batches/i);
  });
  it.each(["rest", "socket"])(
    "should retain cancellation credentials for %s",
    (channel) => {
      const params = { request_id: "r", clientToken: "alias", auth: "alias" };
      expect(
        build({ operation: "cancelSql", cancelRequestId: "r" }, channel).command,
      ).toMatchObject({
        params: { request_id: "r", client_token: credentials.clientToken },
      });
      expect(
        build(
          {
            operation: "cancelSql",
            inputMode: "advanced",
            advancedCommandJson: JSON.stringify({ method: "sql.cancel", params }),
          },
          channel,
        ).command,
      ).toMatchObject({ params: { ...params, client_token: credentials.clientToken } });
    },
  );
});
const commands = (count: number, execution_order: unknown = 0) =>
  Array.from({ length: count }, () => ({ sql, execution_order }));
const column = (type = "text", max_len: unknown = 0) => ({
  name: "value",
  type,
  max_len,
});
const execute = (options: Record<string, unknown>) => ({
  method: "sql.execute",
  params: { sql, options },
  guided: {
    operation: "executeSql",
    sql,
    sqlOptions: {
      timeoutMs: options.timeout_ms,
      maxRows: options.max_rows,
      page: options.page,
      pageSize: options.page_size,
    },
  },
});
const batch = (options: Record<string, unknown>, items = commands(1)) => ({
  method: "sql.executeBatch",
  params: { commands: items, options },
  guided: {
    operation: "executeBatch",
    batchCommandsJson: JSON.stringify(items),
    batchOptions: {
      coalesceInputItems: false,
      timeoutMs: options.timeout_ms,
      maxRows: options.max_rows,
      ...(options.max_parallel_read_only_batch_items !== undefined
        ? { maxParallelReadOnlyBatchItems: options.max_parallel_read_only_batch_items }
        : {}),
    },
  },
});
const bulk = (options: Record<string, unknown>, item = column()) => ({
  method: "sql.bulkInsert",
  params: { table: "fixture", columns: [item], rows: [[null]], options },
  guided: {
    operation: "bulkInsertSql",
    bulkInsertTable: "fixture",
    bulkInsertColumnsJson: JSON.stringify([item]),
    bulkInsertRowsJson: "[[null]]",
    bulkInsertOptions: { timeoutMs: options.timeout_ms },
  },
});

const hubOnly = [
  ...[execute, batch, bulk].map((build) => ({
    ...build({ timeout_ms: 300001 }),
    field: "timeout_ms",
    value: 300001,
  })),
  ...[execute, batch].map((build) => ({
    ...build({ max_rows: 1000001 }),
    field: "max_rows",
    value: 1000001,
  })),
  { ...execute({ page: 1, page_size: 50001 }), field: "page_size", value: 50001 },
  { ...batch({}, commands(33)), field: "commands", value: 33 },
];
const invalidFormat = [
  ...[execute, batch, bulk].map((build) => ({
    ...build({ timeout_ms: 1.5 }),
    field: "timeout_ms",
    value: 1.5,
  })),
  ...[execute, batch].map((build) => ({
    ...build({ max_rows: 1.5 }),
    field: "max_rows",
    value: 1.5,
  })),
  { ...batch({}, commands(1, -1)), field: "execution_order", value: -1 },
  { ...bulk({}, column("bad_type")), field: "type", value: "bad_type" },
  ...[-1, 1.5].map((value) => ({
    ...bulk({}, column("text", value)),
    field: "max_len",
    value,
  })),
  { ...batch({}, commands(1, "0")), field: "execution_order", value: "string" },
  { ...bulk({}, column("text", "0")), field: "max_len", value: "string" },
  { ...execute({ timeout_ms: "1" }), field: "timeout_ms", value: "string" },
  { ...batch({ max_rows: -1 }), field: "max_rows", value: -1 },
  { ...execute({ page: 1.5, page_size: 1 }), field: "page", value: 1.5 },
  {
    ...batch({ max_parallel_read_only_batch_items: 1.5 }),
    field: "max_parallel_read_only_batch_items",
    value: 1.5,
  },
  { ...batch({}, commands(1, 1.5)), field: "execution_order", value: 1.5 },
  { ...bulk({ timeout_ms: 0 }), field: "timeout_ms", value: 0 },
  ...["int", "nvarchar"].map((value) => ({
    ...bulk({}, column(value)),
    field: "type",
    value,
  })),
];
const invalid = [...invalidFormat, ...hubOnly];
const valid = [
  execute({ timeout_ms: 300000, max_rows: 1000000, page: 1, page_size: 50000 }),
  batch({ timeout_ms: 300000, max_rows: 1000000 }, commands(32)),
  ...["i32", "i64", "text", "decimal", "binary", "timestamp"].map((type) =>
    bulk({ timeout_ms: 300000 }, column(type)),
  ),
];

for (const [method, suffix] of Object.entries({
  "sql.execute": "execute",
  "sql.executeBatch": "execute-batch",
  "sql.bulkInsert": "bulk-insert",
})) {
  const file = resolve(
    process.env.PLUG_AGENT_ROOT ?? "../plug_agente",
    "docs/communication/schemas",
    `rpc.params.sql-${suffix}.schema.json`,
  );
  it.runIf(existsSync(file) || process.env.REQUIRE_PLUG_AGENT_CONTRACT === "1")(
    `should distinguish ${method} agent format from Hub limits`,
    () => {
      const schema = JSON.parse(readFileSync(file, "utf8"));
      // Only the legacy branch applies here. Protected plans have separate parity tests.
      const validate = new Ajv2020({ strict: false }).compile(
        schema.oneOf?.[0] ?? schema,
      );
      for (const command of [...valid, ...hubOnly]) {
        if (command.method === method)
          expect(validate(command.params), JSON.stringify(command.params)).toBe(true);
      }
      for (const command of invalidFormat) {
        if (command.method === method)
          expect(validate(command.params), command.field).toBe(false);
      }
    },
  );
}

describe("legacy SQL validation", () => {
  it("should trim the guided column type while requiring exact raw JSON-RPC types", () => {
    const { guided, method, params } = bulk({}, column(" text "));
    const context = createMockExecuteContext({
      credentials,
      parameters: guided,
      responses: [],
    });
    expect(
      buildBuiltCommandRequest(context, 0, credentials, { supportsSocket: false })
        .command,
    ).toMatchObject({ method, params: { columns: [column("text")] } });
    expect(() => parseAdvancedJsonRpcCommand({ method, params })).toThrow(
      "params.columns.0.type",
    );
  });
  it("should reject invalid named params without dropping them from guided batches", async () => {
    const context = createMockExecuteContext({
      credentials,
      parameters: {
        ...batch({}).guided,
        batchCommandsJson: JSON.stringify([{ sql, params: [] }]),
      },
      responses: [],
    });
    await expect(
      executePlugClientNode(context, { supportsSocket: false }),
    ).rejects.toThrow("params");
    expect(context.httpRequestMock).not.toHaveBeenCalled();
  });
  it.each(invalid)(
    "should reject $method $field=$value in advanced JSON",
    ({ method, params, field }) => {
      expect(() => parseAdvancedJsonRpcCommand({ method, params })).toThrow(field);
    },
  );
  it.each(invalid)(
    "should reject guided $method $field=$value before dispatch",
    async ({ guided, field }) => {
      const context = createMockExecuteContext({
        credentials,
        parameters: guided,
        responses: [],
      });
      await expect(
        executePlugClientNode(context, { supportsSocket: false }),
      ).rejects.toThrow(field);
      expect(context.httpRequestMock).not.toHaveBeenCalled();
    },
  );
  it.each(["advanced", "guided"])(
    "should block invalid %s batches before Socket login",
    async (inputMode) => {
      const { method, params, guided } = batch({}, commands(1, -1));
      const context = createMockExecuteContext({
        credentials,
        nodeTypeVersion: 2,
        parameters: {
          ...guided,
          batchOptions: { coalesceInputItems: true },
          inputMode,
          channel: "socket",
          advancedCommandJson: JSON.stringify({ method, params }),
        },
        responses: [],
      });
      const socketExecutor = vi.fn();
      await expect(
        executePlugClientNode(context, { supportsSocket: true, socketExecutor }),
      ).rejects.toThrow("execution_order");
      expect(context.httpRequestMock).not.toHaveBeenCalled();
      expect(socketExecutor).not.toHaveBeenCalled();
    },
  );
  it.each(valid)(
    "should preserve $method boundary values in both modes (#$#)",
    ({ method, params, guided }) => {
      expect(parseAdvancedJsonRpcCommand({ method, params })).toEqual({ method, params });
      const context = createMockExecuteContext({
        credentials,
        parameters: guided,
        responses: [],
      });
      expect(
        buildBuiltCommandRequest(context, 0, credentials, { supportsSocket: false })
          .command,
      ).toMatchObject({ method, params });
    },
  );
  it("should omit guided zero defaults without allowing zero in JSON-RPC limits", () => {
    const { guided, method, params } = execute({ max_rows: 0, page: 0, page_size: 0 });
    const context = createMockExecuteContext({
      credentials,
      parameters: guided,
      responses: [],
    });
    const built = buildBuiltCommandRequest(context, 0, credentials, {
      supportsSocket: false,
    });
    expect(built.command).toHaveProperty("params.options", {});
    expect(() => parseAdvancedJsonRpcCommand({ method, params })).toThrow("max_rows");
  });
});
