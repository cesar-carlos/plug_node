import { describe, expect, it, vi } from "vitest";
import { callSqlExtension } from "../../packages/n8n-nodes-plug-database/generated/shared/contracts/sqlOperation/client";
import { buildBuiltCommandRequest } from "../../packages/n8n-nodes-plug-database/generated/shared/n8n/plugCommandRequestBuilder";
import { parseAdvancedJsonRpcCommand } from "../../packages/n8n-nodes-plug-database/generated/shared/n8n/plugAdvancedJsonRpcValidation";
import { executePlugClientNode } from "../../packages/n8n-nodes-plug-database/generated/shared/n8n/plugClientExecution";
import { buildNodeOutputItems } from "../../packages/n8n-nodes-plug-database/generated/shared/output/nodeOutput";
import { createMockExecuteContext } from "../helpers/mockExecuteFunctions";
import login from "../fixtures/plug/login.success.json";
import { createRestActionIoTransport } from "../../packages/n8n-nodes-plug-database/generated/shared/rest/actionIoTransport";
import { PlugError } from "../../packages/n8n-nodes-plug-database/generated/shared/contracts/errors";
import { executeRestCommand } from "../../packages/n8n-nodes-plug-database/generated/shared/rest/client";

const credentials = {
  user: "fixture@example.com",
  password: "fixture",
  agentId: "fixture-agent",
  clientToken: "fixture-token",
  baseUrl: "https://hub.example.com",
};
const sql = "SELECT :x AS value";
const query = { contractVersion: 1, database: "fixture", sql, params: { x: 1 } };
const column = {
  name: "value",
  ordinal: 1,
  odbc_type: -5,
  type_system: "odbc",
  native_type: "bigint",
  nullable: false,
  size: 8,
  precision: 19,
  scale: 0,
};
const result = { contractVersion: 1, column_metadata: [column] };
const contextFor = (parameters: Record<string, unknown>, responses: unknown[] = []) =>
  createMockExecuteContext({
    credentials,
    parameters: {
      operation: "executeSql",
      sql,
      namedParamsJson: '{"x":1}',
      ...parameters,
    },
    responses,
    nodeTypeVersion: 2,
  });
const build = (params: Record<string, unknown>) =>
  buildBuiltCommandRequest(contextFor(params), 0, credentials, { supportsSocket: true })
    .command;
const raw = {
  method: "sql.execute",
  id: 0,
  params: {
    database: "fixture",
    sql,
    params: query.params,
    client_token: "fixture-token",
    options: { read_only: true },
  },
};
const advanced = (command: unknown) => ({
  inputMode: "advanced",
  advancedCommandJson: JSON.stringify(command),
});
const describeQuery = "sql.describeQuery";

describe("query description", () => {
  it.each(["rest", "socket", "relay"])(
    "should bind account credentials to a single %s n8n description",
    async (channel) => {
      const params = {
        contractVersion: 1,
        sql: "SELECT 1 AS value",
        database: "fixture",
      };
      const context = contextFor(
        {
          resource: "sqlExtension",
          operation: describeQuery,
          extensionParams: JSON.stringify(params),
          actionChannel: channel,
          agentCredentialSource: "account",
        },
        [{ statusCode: 200, body: login }],
      );
      const send = vi.fn(async ({ id }: { id: string }) => ({
        jsonrpc: "2.0",
        id,
        result,
      }));
      const dispose = vi.fn();
      const factory = vi.fn(async () => Object.assign(send, { dispose }));
      const fetcher = vi.fn(async (_url: unknown, init?: RequestInit) => {
        const wire = JSON.parse(String(init?.body));
        const response = await send(wire.command);
        return Response.json({
          agentId: wire.agentId,
          response: {
            type: "single",
            item: { success: true, id: response.id, result: response.result },
          },
        });
      });
      vi.stubGlobal("fetch", fetcher);
      try {
        const [items] = await executePlugClientNode(context, {
          supportsSocket: true,
          actionIoTransportFactory: factory,
        });
        expect(items[0].json).toEqual(result);
        expect(send).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            id: expect.any(String),
            method: describeQuery,
            params: { ...params, client_token: credentials.clientToken },
          }),
        );
        if (channel === "rest") expect(fetcher).toHaveBeenCalledOnce();
        else {
          expect(factory).toHaveBeenCalledWith(
            expect.objectContaining({ relay: channel === "relay" }),
          );
          expect(dispose).toHaveBeenCalledOnce();
        }
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );
  it("should preserve source checks and accept bounded, ordered name-only columns", async () => {
    const expectedSource = { version: 1, dialect: "mssql", identityHash: "a".repeat(64) };
    const expectedStructure = {
      version: 1,
      resources: [
        {
          resource: { schema: "dbo", name: "fixture", type: "table" },
          columns: [
            { name: "value", nativeType: "bigint", nullable: false, size: 8, scale: 0 },
          ],
        },
      ],
    };
    const metadata = {
      contractVersion: 1,
      column_metadata: Array.from({ length: 1024 }, (_, i) => ({
        ordinal: i + 1,
        name: "x".repeat(256),
      })),
    };
    const send = vi.fn(async ({ id }: { id: string }) => ({
      jsonrpc: "2.0",
      id,
      result: metadata,
    }));
    await expect(
      callSqlExtension(send, describeQuery, { ...query, expectedStructure }, "token"),
    ).rejects.toThrow();
    await expect(
      callSqlExtension(
        send,
        describeQuery,
        { ...query, expectedSource, expectedStructure },
        "token",
      ),
    ).resolves.toEqual(metadata);
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        params: expect.objectContaining({ expectedSource, expectedStructure }),
      }),
    );
  });
  it("should send only the description to REST and fail closed on a disabled driver", async () => {
    const fetcher = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const { command } = JSON.parse(String(init?.body));
      expect(command).toMatchObject({
        id: expect.any(String),
        method: describeQuery,
        params: { ...query, client_token: "token" },
      });
      return Response.json(
        {
          success: false,
          error: { code: "CAPABILITY_UNAVAILABLE", details: { effects_possible: false } },
        },
        { status: 409 },
      );
    });
    const transport = createRestActionIoTransport({
      endpoint: "https://fixture.invalid",
      agentId: "fixture",
      bearerToken: () => "fixture",
      fetch: fetcher,
    });
    await expect(
      callSqlExtension(transport, describeQuery, query, "token"),
    ).rejects.toMatchObject({
      code: "CAPABILITY_UNAVAILABLE",
      retryable: false,
      details: { outcome_unknown: false },
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("should dispatch only describeQuery with a credential and accept proven metadata", async () => {
    const send = vi.fn(async ({ id }: { id: string }) => ({
      id,
      jsonrpc: "2.0",
      result,
    }));
    await expect(
      callSqlExtension(send, describeQuery, query, credentials.clientToken),
    ).resolves.toEqual(result);
    expect(send).toHaveBeenCalledExactlyOnceWith({
      method: describeQuery,
      id: expect.any(String),
      jsonrpc: "2.0",
      params: { ...query, client_token: credentials.clientToken },
    });
  });
  it("should reject data or malformed columns without executing a fallback", async () => {
    for (const response of [
      { ...result, rows: [] },
      { ...result, contractVersion: 2 },
      ...[
        [],
        [{}],
        [{ ...column, ordinal: 0 }],
        [column, column],
        [{ name: "x", ordinal: 1, odbc_type: 4 }],
        [{ name: "x", ordinal: 1, type_system: "odbc" }],
        [{ ...column, scale: -1 }],
        [{ ...column, odbc_type: 1.2 }],
        [{ ...column, type_system: "guess" }],
        [{ ...column, unknown: true }],
        [{ ...column, name: "x".repeat(257) }],
        Array.from({ length: 1025 }, (_, i) => ({ name: "x", ordinal: i + 1 })),
      ].map((column_metadata) => ({ contractVersion: 1, column_metadata })),
    ]) {
      const send = vi.fn(async ({ id }: { id: string }) => ({
        jsonrpc: "2.0",
        id,
        result: response,
      }));
      await expect(
        callSqlExtension(send, describeQuery, query, "token"),
      ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
      expect(send).toHaveBeenCalledTimes(1);
    }
  });
  it("should reject invalid descriptions before dispatch", async () => {
    const send = vi.fn();
    for (const invalid of [
      { options: {} },
      { clientToken: "x" },
      { client_token: "x" },
      { auth: "x" },
      { database: " " },
      { contractVersion: 2 },
      { params: [] },
      { sql: "UPDATE t SET x=1" },
      { sql: "SELECT 1;SELECT 2" },
      { sql: "SELECT " + "é".repeat(524288) },
      { expectedStructure: {} },
    ]) {
      await expect(
        callSqlExtension(send, describeQuery, { ...query, ...invalid }, "token"),
      ).rejects.toThrow();
    }
    expect(send).not.toHaveBeenCalled();
  });
});

describe("explicit read-only execution", () => {
  it("should retain materialized Socket rows with Chunk Items selected", async () => {
    const context = contextFor(
      {
        responseMode: "chunkItems",
        channel: "socket",
        sqlOptions: { readOnly: true, database: "fixture" },
      },
      [{ statusCode: 200, body: login }],
    );
    const socketExecutor = vi.fn().mockResolvedValue({
      channel: "socket",
      socketMode: "agentsCommand",
      agentId: "fixture-agent",
      requestId: "r",
      notification: false,
      chunkPayloads: [],
      response: {
        type: "single",
        success: true,
        item: {
          success: true,
          result: { rows: [{ x: 1 }], column_metadata: [{ name: "x" }] },
        },
      },
    });
    const [items] = await executePlugClientNode(context, {
      supportsSocket: true,
      socketExecutor,
    });
    expect(items[0].json).toMatchObject({
      x: 1,
      __plug: { column_metadata: [{ name: "x" }] },
    });
    expect(socketExecutor).toHaveBeenCalledOnce();
  });
  it("should handle a single CTE with quoted semicolons and no automatic streaming", () => {
    const statement = "WITH c AS (SELECT ';delete' AS label) SELECT label FROM c; -- end";
    const options = { database: "fixture", readOnly: true };
    expect(build({ sql: statement, sqlOptions: options })).toMatchObject({
      params: { sql: statement, options: { read_only: true } },
    });
    expect(
      build({
        sql: "SELECT TOP 1000 * FROM fixture",
        channel: "socket",
        sqlOptions: options,
      }),
    ).not.toHaveProperty("params.options.prefer_db_streaming");
    expect(
      build({ sql: "SELECT TOP 1000 * FROM fixture", channel: "socket" }),
    ).toHaveProperty("params.options.prefer_db_streaming", true);
  });
  it("should block batch dispatch through the direct REST client", async () => {
    const requester = vi.fn();
    await expect(
      executeRestCommand(
        requester,
        { credentials, accessToken: "a", refreshToken: "r" },
        {
          operation: "executeSql",
          agentId: "fixture",
          channel: "rest",
          responseMode: "aggregatedJson",
          command: [parseAdvancedJsonRpcCommand(raw)],
        },
      ),
    ).rejects.toThrow(/batch/);
    expect(requester).not.toHaveBeenCalled();
  });
  it.each([1, 2])(
    "should never replay on Socket v%i after a transient error",
    async (version) => {
      const context = createMockExecuteContext({
        credentials,
        parameters: {
          channel: "socket",
          operation: "executeSql",
          sql: "SELECT 1",
          sqlOptions: { database: "fixture", readOnly: true },
        },
        responses: [{ statusCode: 200, body: login }],
        nodeTypeVersion: version,
      });
      const send = vi.fn().mockRejectedValue(
        new PlugError("busy", {
          code: "RATE_LIMITED",
          statusCode: 429,
          retryable: true,
        }),
      );
      await expect(
        executePlugClientNode(context, {
          supportsSocket: true,
          socketExecutor: send,
          legacySocketExecutor: send,
        }),
      ).rejects.toThrow();
      expect(send).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          command: expect.objectContaining({
            params: expect.objectContaining({ options: { read_only: true } }),
          }),
        }),
      );
    },
  );
  it("should reject Retry On Fail and leave the Hub untouched", async () => {
    const context = contextFor({ sqlOptions: { readOnly: true, database: "fixture" } });
    const node = context.getNode();
    context.getNode = () => ({ ...node, retryOnFail: true });
    await expect(
      executePlugClientNode(context, { supportsSocket: false }),
    ).rejects.toThrow(/Retry On Fail/);
    expect(context.httpRequestMock).not.toHaveBeenCalled();
  });
  it.each(["rest", "socket"])(
    "should keep %s requests single and omit streaming hints",
    (channel) => {
      expect(
        build({ channel, sqlOptions: { readOnly: true, database: "fixture" } }),
      ).toMatchObject({
        id: expect.any(String),
        params: { options: { read_only: true }, client_token: credentials.clientToken },
      });
      expect(
        build({ channel, sqlOptions: { readOnly: true, database: "fixture" } }),
      ).not.toHaveProperty("params.options.prefer_db_streaming");
      expect(build({ channel, sqlOptions: { readOnly: false } })).not.toHaveProperty(
        "params.options.read_only",
      );
      expect(
        build({
          channel,
          ...advanced({ ...raw, params: { ...raw.params, client_token: undefined } }),
        }),
      ).toMatchObject(raw);
      expect(parseAdvancedJsonRpcCommand(raw)).toMatchObject(raw);
    },
  );
  it("should reject unsafe and ambiguous requests", () => {
    for (const options of [
      { readOnly: true },
      { readOnly: true, database: "fixture", idempotencyKey: "x" },
      { readOnly: "true", database: "fixture" },
      { readOnly: true, database: "fixture", multiResult: true },
      { readOnly: true, database: "fixture", preferDbStreaming: true },
    ])
      expect(() => build({ sqlOptions: options })).toThrow();
    for (const statement of [
      "DELETE FROM t WHERE x=1",
      "SELECT 1;SELECT 2",
      "WITH x AS (DELETE FROM t RETURNING id) SELECT * FROM x",
      "SELECT * INTO t FROM s",
    ])
      expect(() =>
        build({ sql: statement, sqlOptions: { readOnly: true, database: "fixture" } }),
      ).toThrow();
    for (const command of [
      [raw],
      { ...raw, id: null },
      { ...raw, id: undefined },
      ...[
        { database: undefined },
        { idempotency_key: "x" },
        { client_token: undefined },
        { clientToken: "t" },
        { auth: "t" },
        { options: { read_only: false } },
        { options: { read_only: 1 } },
        { options: { read_only: true, multi_result: true } },
        { options: { read_only: true, prefer_db_streaming: true } },
      ].map((fields) => ({ ...raw, params: { ...raw.params, ...fields } })),
    ])
      expect(() => parseAdvancedJsonRpcCommand(command)).toThrow();
  });
  it.each([401, 409, 429, 503])(
    "should dispatch only once on HTTP %i",
    async (statusCode) => {
      const context = contextFor(
        { sqlOptions: { readOnly: true, database: "fixture" } },
        [
          { statusCode: 200, body: login },
          {
            statusCode,
            body: { code: statusCode === 409 ? "CAPABILITY_UNAVAILABLE" : "UNAVAILABLE" },
          },
        ],
      );
      await expect(
        executePlugClientNode(context, { supportsSocket: false }),
      ).rejects.toThrow();
      expect(context.httpRequestMock).toHaveBeenCalledTimes(2);
      expect(context.httpRequestMock.mock.calls[1][0]).toMatchObject({
        disableFollowRedirect: true,
        body: { command: { params: { options: { read_only: true } } } },
      });
    },
  );
});

it("should expose only recognized fields from legacy metadata and keep raw output intact", () => {
  const render = (column_metadata: unknown) => {
    const response = {
      type: "single",
      success: true,
      item: { id: "rpc", success: true, result: { rows: [{ x: 1 }], column_metadata } },
    } as const;
    const transport = {
      channel: "socket",
      socketMode: "relay",
      agentId: "fixture",
      requestId: "request",
      notification: false,
      response,
      rawResponsePayload: {},
      rawChunkFrames: [],
      chunkPayloads: [{ rows: [{ x: 1 }] }, { rows: [{ x: 2 }] }],
    } as const;
    const input = {
      ...transport,
      rawChunkFrames: [],
      chunkPayloads: [...transport.chunkPayloads],
    };
    expect(buildNodeOutputItems(input, "rawJsonRpc")[0].response).toEqual(response);
    const items = buildNodeOutputItems(input, "chunkItems");
    expect(items[1].__plug).not.toHaveProperty("column_metadata");
    return items[0].__plug;
  };
  expect(render([{ name: "x", unknown: "discard" }])).toMatchObject({
    column_metadata: [{ name: "x" }],
  });
  expect(render([{ name: "x", nullable: "guess" }])).not.toHaveProperty(
    "column_metadata",
  );
});

it("should preserve proven metadata once per result without changing business rows", () => {
  for (const rows of [[], [{ x: 1 }, { x: 2 }]]) {
    const response = {
      type: "single",
      success: true,
      item: { id: "rpc", success: true, result: { rows, column_metadata: [column] } },
    } as const;
    const transport = {
      channel: "rest",
      agentId: "fixture",
      requestId: "request",
      notification: false,
      response,
      raw: { mode: "bridge", agentId: "fixture", requestId: "request", response },
    } as const;
    for (const mode of ["aggregatedJson", "aggregatedSingleItem"] as const) {
      const items = buildNodeOutputItems(transport, mode);
      expect(items[0].__plug).toMatchObject({ column_metadata: [column] });
      if (items.length > 1) expect(items[1].__plug).not.toHaveProperty("column_metadata");
      expect(buildNodeOutputItems(transport, mode, false)[0]).not.toHaveProperty(
        "__plug",
      );
    }
  }
});
