import { describe, expect, it } from "vitest";

import { PlugError } from "../../packages/n8n-nodes-plug-database/generated/shared/contracts/errors";
import {
  serializeErrorForContinueOnFail,
  toNodeFacingError,
} from "../../packages/n8n-nodes-plug-database/generated/shared/output/errorOutput";
import { buildNodeOutputItems } from "../../packages/n8n-nodes-plug-database/generated/shared/output/nodeOutput";
import type {
  JsonObject,
  PlugCommandTransportResult,
} from "../../packages/n8n-nodes-plug-database/generated/shared/contracts/api";

describe("buildNodeOutputItems", () => {
  it.each(["agentsCommand", "relay"] as const)(
    "should skip hidden %s metrics and keep chunk metadata independent",
    (socketMode) => {
      let reads = 0;
      const result: PlugCommandTransportResult = {
        channel: "socket",
        socketMode,
        agentId: "fixture",
        requestId: "request",
        notification: false,
        rawResponsePayload: {},
        rawChunkFrames: [],
        response: { type: "raw", success: false, payload: {} },
        chunkPayloads: [{ rows: [1] }, { rows: [2] }],
        executionMetrics: {
          get attemptCount() {
            reads++;
            return 2;
          },
        },
      };
      expect(buildNodeOutputItems(result, "chunkItems", false)).toEqual([
        { chunk: { rows: [1] } },
        { chunk: { rows: [2] } },
      ]);
      expect(reads).toBe(0);
      const [first, second] = buildNodeOutputItems(result, "chunkItems");
      expect(first.__plug).toMatchObject({
        chunkIndex: 0,
        transport: { attemptCount: 2 },
      });
      expect(second.__plug).toMatchObject({
        chunkIndex: 1,
        transport: { attemptCount: 2 },
      });
      expect(first.__plug).not.toBe(second.__plug);
      expect((first.__plug as JsonObject).transport).not.toBe(
        (second.__plug as JsonObject).transport,
      );
      expect(reads).toBeLessThanOrEqual(2);
    },
  );
  it.each([
    "aggregatedJson",
    "aggregatedSingleItem",
    "chunkItems",
    "rawJsonRpc",
  ] as const)(
    "should reject incomplete socket streams in %s mode even after stream_id was removed",
    (responseMode) => {
      for (const terminalStatus of ["error", "aborted"]) {
        const result: PlugCommandTransportResult = {
          channel: "socket",
          socketMode: "agentsCommand",
          agentId: "agent-1",
          requestId: "request-1",
          notification: false,
          response: {
            type: "single",
            success: true,
            item: { id: "rpc-1", success: true, result: { rows: [{ id: 1 }] } },
          },
          rawResponsePayload: {},
          chunkPayloads: [{ rows: [{ id: 2 }] }],
          rawChunkFrames: [],
          completePayload: {
            terminal_status: terminalStatus,
            error_code: "RELAY_STREAM_TIMEOUT",
          },
        };
        expect(() => buildNodeOutputItems(result, responseMode)).toThrow(
          terminalStatus === "error"
            ? "The socket SQL stream ended with an error."
            : "The socket SQL stream was aborted before completion.",
        );
      }
    },
  );
  it("returns one item per SQL row for aggregated JSON output", () => {
    const result: PlugCommandTransportResult = {
      channel: "rest",
      agentId: "agent-1",
      requestId: "request-1",
      notification: false,
      response: {
        type: "single",
        success: true,
        item: {
          id: "rpc-1",
          success: true,
          result: {
            rows: [
              { id: 1, name: "Alpha" },
              { id: 2, name: "Beta" },
            ],
          },
        },
      },
      raw: {
        mode: "bridge",
        agentId: "agent-1",
        requestId: "request-1",
        response: {
          type: "single",
          success: true,
          item: {
            id: "rpc-1",
            success: true,
            result: {
              rows: [
                { id: 1, name: "Alpha" },
                { id: 2, name: "Beta" },
              ],
            },
          },
        },
      },
    };

    const items = buildNodeOutputItems(result, "aggregatedJson");

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      id: 1,
      name: "Alpha",
    });
    expect(items[1]).toMatchObject({
      id: 2,
      name: "Beta",
    });
  });

  it("returns one item with rows[] for aggregated single item output", () => {
    const result: PlugCommandTransportResult = {
      channel: "rest",
      agentId: "agent-1",
      requestId: "request-1",
      notification: false,
      response: {
        type: "single",
        success: true,
        item: {
          id: "rpc-1",
          success: true,
          result: {
            rows: [
              { id: 1, name: "Alpha" },
              { id: 2, name: "Beta" },
            ],
            row_count: 2,
          },
        },
      },
      raw: {
        mode: "bridge",
        agentId: "agent-1",
        requestId: "request-1",
        response: {
          type: "single",
          success: true,
          item: {
            id: "rpc-1",
            success: true,
            result: {
              rows: [
                { id: 1, name: "Alpha" },
                { id: 2, name: "Beta" },
              ],
              row_count: 2,
            },
          },
        },
      },
    };

    const items = buildNodeOutputItems(result, "aggregatedSingleItem");

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      rowCount: 2,
      rows: [
        { id: 1, name: "Alpha" },
        { id: 2, name: "Beta" },
      ],
      __plug: {
        agentId: "agent-1",
        requestId: "request-1",
      },
    });
  });

  it("returns one synthetic item when aggregated single item receives zero SQL rows", () => {
    const result: PlugCommandTransportResult = {
      channel: "rest",
      agentId: "agent-1",
      requestId: "request-1",
      notification: false,
      response: {
        type: "single",
        success: true,
        item: {
          id: "rpc-1",
          success: true,
          result: {
            rows: [],
            row_count: 0,
          },
        },
      },
      raw: {
        mode: "bridge",
        agentId: "agent-1",
        requestId: "request-1",
        response: {
          type: "single",
          success: true,
          item: {
            id: "rpc-1",
            success: true,
            result: {
              rows: [],
            },
          },
        },
      },
    };

    const items = buildNodeOutputItems(result, "aggregatedSingleItem");

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      rowCount: 0,
      rows: [],
      __plug: {
        emptyResult: true,
      },
    });
  });

  it("aggregates socket stream rows into one item for aggregated single item mode", () => {
    const result: PlugCommandTransportResult = {
      channel: "socket",
      socketMode: "relay",
      agentId: "agent-1",
      requestId: "request-1",
      notification: false,
      conversationId: "conversation-1",
      accepted: {
        success: true,
        conversationId: "conversation-1",
        requestId: "request-1",
      },
      connectionReady: {
        id: "connection-1",
        message: "ready",
        user: {
          id: "client-1",
        },
      },
      response: {
        type: "single",
        success: true,
        item: {
          id: "rpc-1",
          success: true,
          result: {
            stream_id: "stream-1",
            rows: [{ id: 1, name: "Alpha" }],
          },
        },
      },
      rawResponsePayload: {
        stream_id: "stream-1",
      },
      chunkPayloads: [
        {
          rows: [{ id: 2, name: "Beta" }],
        },
      ],
      completePayload: {
        terminal_status: "completed",
      },
      rawResponseFrame: {
        schemaVersion: "1.0",
        enc: "json",
        cmp: "none",
        signed: false,
        payload: {
          event: "relay:rpc.response",
        },
      },
      rawChunkFrames: [
        {
          schemaVersion: "1.0",
          enc: "json",
          cmp: "none",
          signed: false,
          payload: {
            event: "relay:rpc.chunk",
          },
        },
      ],
      rawCompleteFrame: {
        schemaVersion: "1.0",
        enc: "json",
        cmp: "none",
        signed: false,
        payload: {
          event: "relay:rpc.complete",
        },
      },
    };

    const items = buildNodeOutputItems(result, "aggregatedSingleItem");

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      rowCount: 2,
      rows: [
        { id: 1, name: "Alpha" },
        { id: 2, name: "Beta" },
      ],
    });
    // Reusing the transport result must not append the same chunk a second time.
    expect(buildNodeOutputItems(result, "aggregatedSingleItem")).toEqual(items);
  });

  it("returns one synthetic item when aggregated JSON receives row_count 0 without a rows array", () => {
    const result: PlugCommandTransportResult = {
      channel: "rest",
      agentId: "agent-1",
      requestId: "request-1",
      notification: false,
      response: {
        type: "single",
        success: true,
        item: {
          id: "rpc-1",
          success: true,
          result: {
            row_count: 0,
          },
        },
      },
      raw: {
        mode: "bridge",
        agentId: "agent-1",
        requestId: "request-1",
        response: {
          type: "single",
          success: true,
          item: {
            id: "rpc-1",
            success: true,
            result: {
              row_count: 0,
            },
          },
        },
      },
    };

    const items = buildNodeOutputItems(result, "aggregatedJson");

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      rowCount: 0,
      rows: [],
      __plug: {
        emptyResult: true,
      },
    });
  });

  it("returns one synthetic item when aggregated JSON receives zero SQL rows", () => {
    const result: PlugCommandTransportResult = {
      channel: "rest",
      agentId: "agent-1",
      requestId: "request-1",
      notification: false,
      response: {
        type: "single",
        success: true,
        item: {
          id: "rpc-1",
          success: true,
          result: {
            rows: [],
            row_count: 0,
          },
        },
      },
      raw: {
        mode: "bridge",
        agentId: "agent-1",
        requestId: "request-1",
        response: {
          type: "single",
          success: true,
          item: {
            id: "rpc-1",
            success: true,
            result: {
              rows: [],
            },
          },
        },
      },
    };

    const items = buildNodeOutputItems(result, "aggregatedJson");

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      rowCount: 0,
      rows: [],
      __plug: {
        emptyResult: true,
        agentId: "agent-1",
      },
    });
  });

  it("can omit __plug metadata when requested", () => {
    const result: PlugCommandTransportResult = {
      channel: "rest",
      agentId: "agent-1",
      requestId: "request-1",
      notification: false,
      response: {
        type: "single",
        success: true,
        item: {
          id: "rpc-1",
          success: true,
          result: {
            rows: [{ id: 1, name: "Alpha" }],
          },
        },
      },
      raw: {
        mode: "bridge",
        agentId: "agent-1",
        requestId: "request-1",
        response: {
          type: "single",
          success: true,
          item: {
            id: "rpc-1",
            success: true,
            result: {
              rows: [{ id: 1, name: "Alpha" }],
            },
          },
        },
      },
    };

    const items = buildNodeOutputItems(result, "aggregatedJson", false);

    expect(items).toEqual([{ id: 1, name: "Alpha" }]);
  });

  it("returns one item per socket chunk in chunkItems mode", () => {
    const result: PlugCommandTransportResult = {
      channel: "socket",
      socketMode: "relay",
      agentId: "agent-1",
      requestId: "request-1",
      notification: false,
      conversationId: "conversation-1",
      accepted: {
        success: true,
        conversationId: "conversation-1",
        requestId: "request-1",
      },
      connectionReady: {
        id: "connection-1",
        message: "ready",
        user: {
          id: "client-1",
        },
      },
      response: {
        type: "single",
        success: true,
        item: {
          id: "rpc-1",
          success: true,
          result: {
            stream_id: "stream-1",
            rows: [{ id: 1, name: "Alpha" }],
          },
        },
      },
      rawResponsePayload: {
        stream_id: "stream-1",
      },
      chunkPayloads: [
        {
          rows: [{ id: 2, name: "Beta" }],
        },
        {
          rows: [{ id: 3, name: "Gamma" }],
        },
      ],
      completePayload: {
        terminal_status: "completed",
      },
      rawResponseFrame: {
        schemaVersion: "1.0",
        enc: "json",
        cmp: "none",
        signed: false,
        payload: {
          event: "relay:rpc.response",
        },
      },
      rawChunkFrames: [
        {
          schemaVersion: "1.0",
          enc: "json",
          cmp: "none",
          signed: false,
          payload: {
            event: "relay:rpc.chunk",
          },
        },
        {
          schemaVersion: "1.0",
          enc: "json",
          cmp: "none",
          signed: false,
          payload: {
            event: "relay:rpc.chunk",
          },
        },
      ],
      rawCompleteFrame: {
        schemaVersion: "1.0",
        enc: "json",
        cmp: "none",
        signed: false,
        payload: {
          event: "relay:rpc.complete",
        },
      },
    };

    const items = buildNodeOutputItems(result, "chunkItems");

    expect(items).toEqual([
      {
        __plug: {
          channel: "socket",
          socketMode: "relay",
          agentId: "agent-1",
          requestId: "request-1",
          conversationId: "conversation-1",
          chunkIndex: 0,
        },
        chunk: {
          rows: [{ id: 2, name: "Beta" }],
        },
      },
      {
        __plug: {
          channel: "socket",
          socketMode: "relay",
          agentId: "agent-1",
          requestId: "request-1",
          conversationId: "conversation-1",
          chunkIndex: 1,
        },
        chunk: {
          rows: [{ id: 3, name: "Gamma" }],
        },
      },
    ]);
  });

  it("can omit metadata from socket chunkItems output", () => {
    const result: PlugCommandTransportResult = {
      channel: "socket",
      socketMode: "relay",
      agentId: "agent-1",
      requestId: "request-1",
      notification: false,
      conversationId: "conversation-1",
      accepted: {
        success: true,
        conversationId: "conversation-1",
        requestId: "request-1",
      },
      connectionReady: {
        id: "connection-1",
        message: "ready",
        user: {
          id: "client-1",
        },
      },
      response: {
        type: "single",
        success: true,
        item: {
          id: "rpc-1",
          success: true,
          result: {
            stream_id: "stream-1",
            rows: [],
          },
        },
      },
      rawResponsePayload: {
        stream_id: "stream-1",
      },
      chunkPayloads: [
        {
          rows: [{ id: 2, name: "Beta" }],
        },
      ],
      completePayload: {
        terminal_status: "completed",
      },
      rawResponseFrame: {
        schemaVersion: "1.0",
        enc: "json",
        cmp: "none",
        signed: false,
        payload: {
          event: "relay:rpc.response",
        },
      },
      rawChunkFrames: [
        {
          schemaVersion: "1.0",
          enc: "json",
          cmp: "none",
          signed: false,
          payload: {
            event: "relay:rpc.chunk",
          },
        },
      ],
      rawCompleteFrame: {
        schemaVersion: "1.0",
        enc: "json",
        cmp: "none",
        signed: false,
        payload: {
          event: "relay:rpc.complete",
        },
      },
    };

    const items = buildNodeOutputItems(result, "chunkItems", false);

    expect(items).toEqual([
      {
        chunk: {
          rows: [{ id: 2, name: "Beta" }],
        },
      },
    ]);
  });

  it("includes transport execution metrics in __plug when metadata is enabled", () => {
    const result: PlugCommandTransportResult = {
      channel: "rest",
      agentId: "agent-1",
      requestId: "request-1",
      notification: false,
      executionMetrics: {
        attemptCount: 2,
        lastRetryDelayMs: 250,
      },
      response: {
        type: "single",
        success: true,
        item: {
          id: "rpc-1",
          success: true,
          result: {
            rows: [{ CodCliente: 1 }],
          },
        },
      },
      raw: {
        mode: "bridge",
        agentId: "agent-1",
        requestId: "request-1",
        response: {
          type: "single",
          success: true,
          item: {
            id: "rpc-1",
            success: true,
            result: {
              rows: [{ CodCliente: 1 }],
            },
          },
        },
      },
    };

    const items = buildNodeOutputItems(result, "aggregatedJson", true);

    expect(items[0].__plug).toMatchObject({
      transport: {
        attemptCount: 2,
        lastRetryDelayMs: 250,
      },
    });
  });

  it("promotes aggregatedJson to a single item when autoPerformanceHints and rows exceed 1000", () => {
    const rows = Array.from({ length: 1001 }, (_, index) => ({ id: index + 1 }));
    const result: PlugCommandTransportResult = {
      channel: "rest",
      agentId: "agent-1",
      requestId: "request-1",
      notification: false,
      response: {
        type: "single",
        success: true,
        item: {
          id: "rpc-1",
          success: true,
          result: {
            rows,
          },
        },
      },
      raw: {
        mode: "bridge",
        agentId: "agent-1",
        requestId: "request-1",
        response: {
          type: "single",
          success: true,
          item: {
            id: "rpc-1",
            success: true,
            result: {
              rows,
            },
          },
        },
      },
    };

    const items = buildNodeOutputItems(result, "aggregatedJson", true, true);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      rowCount: 1001,
      rows,
      __plug: {
        promotedToSingleItem: true,
      },
    });
  });

  it("does not promote aggregatedJson large results when autoPerformanceHints is off", () => {
    const rows = Array.from({ length: 1001 }, (_, index) => ({ id: index + 1 }));
    const result: PlugCommandTransportResult = {
      channel: "rest",
      agentId: "agent-1",
      requestId: "request-1",
      notification: false,
      response: {
        type: "single",
        success: true,
        item: {
          id: "rpc-1",
          success: true,
          result: {
            rows,
          },
        },
      },
      raw: {
        mode: "bridge",
        agentId: "agent-1",
        requestId: "request-1",
        response: {
          type: "single",
          success: true,
          item: {
            id: "rpc-1",
            success: true,
            result: {
              rows,
            },
          },
        },
      },
    };

    const items = buildNodeOutputItems(result, "aggregatedJson", true, false);

    expect(items).toHaveLength(1001);
  });

  it("includes serverTimings with agentPhases in __plug.transport when metadata is enabled", () => {
    const result: PlugCommandTransportResult = {
      channel: "socket",
      socketMode: "relay",
      agentId: "agent-1",
      requestId: "request-1",
      notification: false,
      executionMetrics: {
        serverTimings: {
          schemaVersion: 1,
          phasesMs: {
            agent_to_hub_ms: 180.5,
          },
          agentPhases: {
            schemaVersion: 1,
            phasesMs: {
              db_execute_ms: 142.5,
            },
          },
        },
      },
      response: {
        type: "single",
        success: true,
        item: {
          id: "rpc-1",
          success: true,
          result: {
            rows: [{ CodCliente: 1 }],
          },
        },
      },
      rawResponsePayload: {
        jsonrpc: "2.0",
        id: "rpc-1",
        result: { rows: [{ CodCliente: 1 }] },
      },
      chunkPayloads: [],
      rawChunkFrames: [],
    };

    const items = buildNodeOutputItems(result, "aggregatedJson", true);

    expect(items[0].__plug).toMatchObject({
      transport: {
        serverTimings: {
          schemaVersion: 1,
          phasesMs: {
            agent_to_hub_ms: 180.5,
          },
          agentPhases: {
            schemaVersion: 1,
            phasesMs: {
              db_execute_ms: 142.5,
            },
          },
        },
      },
    });
  });
});

describe("error output helpers", () => {
  it("should keep only safe dispatch flags and discourage retry on an unknown outcome", () => {
    const error = new PlugError("Unavailable", {
      code: "SERVICE_UNAVAILABLE",
      statusCode: 503,
      retryable: true,
      details: { commandDispatched: true, outcomeUnknown: true, secret: "hidden" },
    });
    const result = serializeErrorForContinueOnFail(error);
    expect(result).toMatchObject({
      code: "SERVICE_UNAVAILABLE",
      statusCode: 503,
      retryable: false,
      description: expect.stringMatching(/outcome/i),
    });
    expect(result.details).toEqual({ commandDispatched: true, outcomeUnknown: true });
  });
  it("strips technicalMessage and details from node-facing Plug errors", () => {
    const sanitized = toNodeFacingError(
      new PlugError("Operator-safe message", {
        code: "RPC_-32000",
        technicalMessage: "internal stack trace",
        details: { sqlState: "42000" },
      }),
    );

    expect(sanitized).toBeInstanceOf(PlugError);
    expect((sanitized as PlugError).message).toBe("Operator-safe message");
    expect((sanitized as PlugError).technicalMessage).toBeUndefined();
    expect((sanitized as PlugError).details).toBeUndefined();
  });

  it("keeps continue-on-fail serialization compact and includes technicalMessage when present", () => {
    expect(
      serializeErrorForContinueOnFail(
        new PlugError("failed", {
          code: "PLUG_ERROR",
          technicalMessage: "hidden",
          details: { secret: true },
        }),
      ),
    ).toEqual({
      message: "failed",
      code: "PLUG_ERROR",
      retryable: false,
      technicalMessage: "hidden",
    });
  });

  it("omits technicalMessage from continue-on-fail output when absent", () => {
    expect(
      serializeErrorForContinueOnFail(
        new PlugError("failed", {
          code: "PLUG_ERROR",
        }),
      ),
    ).toEqual({
      message: "failed",
      code: "PLUG_ERROR",
      retryable: false,
    });
  });
});
