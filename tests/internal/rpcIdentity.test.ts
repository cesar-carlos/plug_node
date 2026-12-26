import { describe, expect, it } from "vitest";
import { assertRpcResponseIdentity } from "../../shared/contracts/rpcIdentity";
import { executeRestCommand } from "../../shared/rest/client";
import type {
  BuiltCommandRequest,
  PlugHttpRequester,
  PlugSession,
} from "../../shared/contracts/api";

describe("RPC response identity", () => {
  it("should tolerate legacy offline placeholders only for notifications in mixed batches", () => {
    const commands = [{ id: "one" }, { id: null }];
    const error = {
      code: -32000,
      message: "agent_offline",
      data: { reason: "agent_disconnected_at_dispatch" },
    };
    const item = { id: "one", success: false, error };
    const placeholder = { ...item, id: null };
    const envelope = { type: "batch", success: false, items: [item, placeholder] };
    expect(() => assertRpcResponseIdentity(envelope, commands)).not.toThrow();
    expect(() => assertRpcResponseIdentity([item], commands)).not.toThrow();
    expect(() => assertRpcResponseIdentity(envelope, [{ id: "one" }])).toThrow(
      /identity/,
    );
    for (const invalid of [
      { ...placeholder, success: true },
      { ...placeholder, error: { code: -32000, message: "other" } },
      { ...item, id: "other" },
    ]) {
      expect(() =>
        assertRpcResponseIdentity({ ...envelope, items: [item, invalid] }, commands),
      ).toThrow(/identity/);
    }
  });
  it("should distinguish typed batch IDs and check known IDs alongside generated ones", () => {
    expect(() =>
      assertRpcResponseIdentity([{ id: 1 }, { id: "1" }], [{ id: "1" }, { id: 1 }]),
    ).not.toThrow();
    expect(() =>
      assertRpcResponseIdentity(
        [{ id: "wrong" }, { id: "generated" }],
        [{ id: "known" }, {}],
      ),
    ).toThrow(/identity/);
    expect(() =>
      assertRpcResponseIdentity(
        [{ id: "known" }, { id: "generated" }],
        [{ id: "known" }, {}],
      ),
    ).not.toThrow();
  });
  it("checks completeness even when the Hub generates request IDs", () => {
    expect(() => assertRpcResponseIdentity([], [{}, {}])).toThrow(/incomplete/);
    expect(() =>
      assertRpcResponseIdentity([{ id: "generated-1" }, { id: "generated-2" }], [{}, {}]),
    ).not.toThrow();
    expect(() =>
      assertRpcResponseIdentity([], [{ id: null }, { id: null }]),
    ).not.toThrow();
  });
  it.each([{ id: 7 }, { id: "7" }, {}])(
    "preserves numeric IDs and legacy missing IDs (%j)",
    (item) => {
      expect(() =>
        assertRpcResponseIdentity({ type: "single", item }, { id: 7 }),
      ).not.toThrow();
    },
  );
  it("accepts reordered batches and rejects foreign or repeated IDs", () => {
    const commands = [{ id: "one" }, { id: 2 }];
    expect(() =>
      assertRpcResponseIdentity([{ id: "2" }, { id: "one" }], commands),
    ).not.toThrow();
    for (const items of [
      [{ id: "foreign" }],
      [{ id: "one" }, { id: "one" }],
      [{ id: null }],
    ]) {
      expect(() => assertRpcResponseIdentity({ type: "batch", items }, commands)).toThrow(
        /identity/,
      );
    }
  });
  it("preserves hub-generated IDs and notifications", () => {
    expect(() => assertRpcResponseIdentity({ id: "generated" }, {})).not.toThrow();
    expect(() =>
      assertRpcResponseIdentity({ type: "notification" }, { id: null }),
    ).not.toThrow();
    expect(() =>
      assertRpcResponseIdentity({ id: "hub" }, { id: "client" }, "hub"),
    ).not.toThrow();
  });
});

describe("REST response correlation", () => {
  it.each([
    { agentId: "other-agent", id: "cmd", valid: false },
    { agentId: "agent", id: "other-command", valid: false },
    { agentId: "agent", id: "cmd", valid: true },
    { agentId: "agent", id: "hub", valid: true },
    { agentId: "agent", id: undefined, valid: true },
  ])("checks response identity (%j)", async ({ agentId, id, valid }) => {
    const requester: PlugHttpRequester = async <T>() => ({
      statusCode: 200,
      headers: {},
      body: {
        agentId,
        requestId: "hub",
        response: {
          type: "single",
          success: true,
          item: { id, success: true, result: { rows: [] } },
        },
      } as T,
    });
    const session: PlugSession = {
      credentials: {
        user: "fixture",
        password: "fixture",
        baseUrl: "https://fixture.invalid",
      },
      accessToken: "fixture",
    };
    const request: BuiltCommandRequest = {
      operation: "executeSql",
      channel: "rest",
      agentId: "agent",
      responseMode: "aggregatedJson",
      command: {
        jsonrpc: "2.0",
        id: "cmd",
        method: "sql.execute",
        params: { sql: "SELECT 1" },
      },
    };
    const result = executeRestCommand(requester, session, request);
    if (valid) await expect(result).resolves.toMatchObject({ agentId: "agent" });
    else
      await expect(result).rejects.toMatchObject({
        code: "PLUG_VALIDATION_ERROR",
        retryable: false,
      });
  });
});
