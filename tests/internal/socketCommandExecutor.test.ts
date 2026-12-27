import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  PlugSession,
  RelayConnectionReadyPayload,
} from "../../packages/n8n-nodes-plug-database/generated/shared/contracts/api";
import { encodePayloadFrame } from "../../packages/n8n-nodes-plug-database/generated/shared/socket/payloadFrameCodec";
import * as consumer from "../../packages/n8n-nodes-plug-database/generated/shared/socket/consumerCommandSession";
import {
  PlugError,
  PlugTimeoutError,
} from "../../packages/n8n-nodes-plug-database/generated/shared/contracts/errors";
import { createSocketCommandExecutor } from "../../packages/n8n-nodes-plug-database/nodes/PlugDatabase/socketCommandExecutor";

const createdSockets: MockSocket[] = [];
let suppressProbeResponse = false;
let suppressCommandResponse = false;
let commandResponseRequestId: string | undefined;
let probeEmitCount = 0;

const readCommandRequestId = (payload: unknown): string | undefined =>
  typeof payload === "object" &&
  payload !== null &&
  typeof (payload as { readonly requestId?: unknown }).requestId === "string"
    ? (payload as { readonly requestId: string }).requestId
    : undefined;

class MockSocket {
  connected = false;

  readonly handlers = new Map<string, Set<(payload: unknown) => void>>();

  constructor(
    readonly url: string,
    readonly options: Record<string, unknown>,
  ) {}

  connect(): void {
    this.connected = true;
    queueMicrotask(() => {
      this.dispatch(
        "connection:ready",
        encodePayloadFrame(
          {
            id: "socket-1",
            message: "Consumer socket connected successfully",
            user: {
              sub: "client-1",
              role: "client",
            },
          } as RelayConnectionReadyPayload,
          { requestId: "handshake", compression: "none" },
        ),
      );
    });
  }

  disconnect(): void {
    const wasConnected = this.connected;
    this.connected = false;

    if (wasConnected) {
      this.dispatch("disconnect", "io client disconnect");
    }
  }

  on(event: string, handler: (payload: unknown) => void): void {
    const eventHandlers =
      this.handlers.get(event) ?? new Set<(payload: unknown) => void>();
    eventHandlers.add(handler);
    this.handlers.set(event, eventHandlers);
  }

  off(event: string, handler: (payload: unknown) => void): void {
    this.handlers.get(event)?.delete(handler);
  }

  emit(event: string, payload?: unknown): void {
    if (event === "agents:command") {
      const isProbe =
        typeof payload === "object" &&
        payload !== null &&
        "command" in payload &&
        typeof (payload as { command?: { method?: string; id?: unknown } }).command ===
          "object" &&
        (payload as { command?: { method?: string; id?: unknown } }).command?.method ===
          "rpc.discover" &&
        typeof (payload as { command?: { id?: unknown } }).command?.id === "string" &&
        (payload as { command?: { params?: unknown } }).command?.params === undefined;

      if (isProbe && suppressProbeResponse) {
        return;
      }

      if (isProbe) {
        probeEmitCount += 1;
      }

      if (!isProbe && suppressCommandResponse) {
        return;
      }

      const requestId =
        !isProbe && commandResponseRequestId
          ? commandResponseRequestId
          : (readCommandRequestId(payload) ??
            `request-${createdSockets.indexOf(this) + 1}`);

      queueMicrotask(() => {
        this.dispatch("agents:command_response", {
          success: true,
          requestId,
          response: {
            type: "single",
            success: true,
            item: {
              id: requestId,
              success: true,
              result: {
                ...(isProbe
                  ? {
                      openrpc: "1.3.2",
                      info: {
                        title: "Fixture",
                        version: "1",
                        description: "x".repeat(65536),
                      },
                      methods: [],
                    }
                  : { policy: "approved" }),
              },
            },
          },
        });
      });
    }
  }

  dispatch(event: string, payload: unknown): void {
    for (const handler of this.handlers.get(event) ?? []) {
      handler(payload);
    }
  }
}

vi.mock("socket.io-client", () => ({
  io: (url: string, options: Record<string, unknown>) => {
    const socket = new MockSocket(url, options);
    createdSockets.push(socket);
    return socket;
  },
}));

const session: PlugSession = {
  credentials: {
    user: "client@example.com",
    password: "secret",
    agentId: "agent-1",
    clientToken: "client-token",
    baseUrl: "https://plug-server.example.com/api/v1",
  },
  accessToken: "access-1",
  refreshToken: "refresh-1",
  loginResponse: {
    accessToken: "access-1",
    refreshToken: "refresh-1",
    client: {
      id: "client-1",
      userId: "user-1",
      email: "client@example.com",
      name: "Plug",
      lastName: "Client",
      status: "active",
      role: "client",
    },
  },
};

describe("ConsumerSocketExecutionManager", () => {
  it.each(["SOCKET_CONNECT_ERROR", "SOCKET_DISCONNECTED", "ACCOUNT_BLOCKED"])(
    "should preserve a %s probe error and only cache evidence of a responding server",
    async (code) => {
      const failure = new PlugError("Probe failed", {
        code,
        authRelated: code === "ACCOUNT_BLOCKED",
      });
      const wire = vi
        .spyOn(consumer, "executeConsumerCommand")
        .mockRejectedValueOnce(failure);
      const fallback = vi.fn();
      const executor = createSocketCommandExecutor(fallback);
      const input = {
        session,
        agentId: "agent-1",
        responseMode: "aggregatedJson" as const,
        command: {
          jsonrpc: "2.0" as const,
          method: "rpc.discover" as const,
          id: "discovery",
          params: {},
        },
      };
      try {
        await expect(executor.execute(input)).rejects.toBe(failure);
        await executor.execute(input);
        expect(probeEmitCount).toBe(code === "ACCOUNT_BLOCKED" ? 0 : 1);
        expect(fallback).not.toHaveBeenCalled();
      } finally {
        wire.mockRestore();
        executor.close();
      }
    },
  );

  it("should preserve a dispatched SQL failure and forbid relay replay", async () => {
    const fallback = vi.fn();
    const executor = createSocketCommandExecutor(fallback);
    const command = {
      jsonrpc: "2.0" as const,
      method: "sql.execute" as const,
      id: "statement",
      params: { sql: "SELECT 1" },
    };
    const input = {
      session,
      agentId: "agent-1",
      responseMode: "aggregatedJson" as const,
      command,
    };
    const wire = vi.spyOn(consumer, "executeConsumerCommand");
    try {
      await executor.execute(input);
      const failure = new PlugError("Disconnected", {
        code: "SOCKET_DISCONNECTED",
        retryable: true,
        details: { commandDispatched: true },
      });
      wire.mockRejectedValueOnce(failure);
      await expect(executor.execute(input)).rejects.toBe(failure);
      await executor.execute(input);
      expect(probeEmitCount).toBe(2);
      wire.mockRejectedValueOnce(new PlugTimeoutError("Timeout"));
      await expect(
        executor.execute({ ...input, command: [command] }),
      ).rejects.toMatchObject({
        code: "PLUG_VALIDATION_ERROR",
        message: expect.stringContaining("correlated agents:command"),
      });
      expect(fallback).not.toHaveBeenCalled();
    } finally {
      wire.mockRestore();
      executor.close();
    }
  });

  it("should close an active probe and prevent subsequent command dispatch", async () => {
    const { ConsumerSocketExecutionManager } =
      await import("../../packages/n8n-nodes-plug-database/nodes/PlugDatabase/socketCommandExecutor");
    const manager = new ConsumerSocketExecutionManager();
    suppressProbeResponse = true;
    const input = {
      session,
      agentId: "agent-1",
      command: { jsonrpc: "2.0", method: "sql.execute", id: "blocked", params: {} },
      responseMode: "aggregatedJson" as const,
    };
    const result = manager.execute(input);
    const rejected = expect(result).rejects.toBeDefined();
    await vi.waitFor(() =>
      expect(createdSockets[0]?.handlers.get("agents:command_response")?.size).toBe(1),
    );
    manager.close();
    manager.close();
    await rejected;
    await expect(manager.execute(input)).rejects.toThrow(/closed/);
    expect(createdSockets).toHaveLength(1);
    expect(
      [...createdSockets[0].handlers.values()].every((handlers) => handlers.size === 0),
    ).toBe(true);
  });

  it("should share one concurrent hub probe across agents and expire its result after 60 seconds", async () => {
    const { ConsumerSocketExecutionManager } =
      await import("../../packages/n8n-nodes-plug-database/nodes/PlugDatabase/socketCommandExecutor");
    const manager = new ConsumerSocketExecutionManager();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    try {
      const input = (index: number) => ({
        session,
        agentId: `agent-${index}`,
        command: {
          jsonrpc: "2.0",
          method: "client_token.getPolicy",
          id: `concurrent-${index}`,
          params: {},
        },
        responseMode: "aggregatedJson" as const,
      });
      const responses = await Promise.all(
        [1, 2, 3, 4].map((index) => manager.execute(input(index))),
      );
      expect(probeEmitCount).toBe(1);
      expect(responses.map((response) => response.agentId)).toEqual([
        "agent-1",
        "agent-2",
        "agent-3",
        "agent-4",
      ]);
      expect(createdSockets).toHaveLength(1);
      now.mockReturnValue(61_000);
      await manager.execute(input(5));
      expect(probeEmitCount).toBe(2);
    } finally {
      now.mockRestore();
      manager.close();
    }
  });

  beforeEach(() => {
    createdSockets.length = 0;
    suppressProbeResponse = false;
    suppressCommandResponse = false;
    commandResponseRequestId = undefined;
    probeEmitCount = 0;
  });

  it("reuses one /consumers socket across multiple commands in the same execution", async () => {
    const { ConsumerSocketExecutionManager } =
      await import("../../packages/n8n-nodes-plug-database/nodes/PlugDatabase/socketCommandExecutor");
    const manager = new ConsumerSocketExecutionManager();

    await manager.execute({
      session,
      agentId: "agent-1",
      command: {
        jsonrpc: "2.0",
        method: "client_token.getPolicy",
        id: "request-1",
        params: {
          client_token: "client-token",
        },
      },
      responseMode: "aggregatedJson",
      timeoutMs: 5000,
      payloadFrameCompression: "default",
    });
    await manager.execute({
      session,
      agentId: "agent-1",
      command: {
        jsonrpc: "2.0",
        method: "client_token.getPolicy",
        id: "request-2",
        params: {
          client_token: "client-token",
        },
      },
      responseMode: "aggregatedJson",
      timeoutMs: 5000,
      payloadFrameCompression: "default",
    });

    expect(createdSockets).toHaveLength(1);
    manager.close();
  }, 15_000);

  it("opens a fresh socket after a disconnect between items", async () => {
    const { ConsumerSocketExecutionManager } =
      await import("../../packages/n8n-nodes-plug-database/nodes/PlugDatabase/socketCommandExecutor");
    const manager = new ConsumerSocketExecutionManager();

    await manager.execute({
      session,
      agentId: "agent-1",
      command: {
        jsonrpc: "2.0",
        method: "client_token.getPolicy",
        id: "request-1",
        params: {
          client_token: "client-token",
        },
      },
      responseMode: "aggregatedJson",
      timeoutMs: 5000,
      payloadFrameCompression: "default",
    });

    createdSockets[0].dispatch("disconnect", "transport closed");

    await manager.execute({
      session,
      agentId: "agent-1",
      command: {
        jsonrpc: "2.0",
        method: "client_token.getPolicy",
        id: "request-2",
        params: {
          client_token: "client-token",
        },
      },
      responseMode: "aggregatedJson",
      timeoutMs: 5000,
      payloadFrameCompression: "default",
    });

    expect(createdSockets).toHaveLength(2);
    manager.close();
  }, 15_000);

  it("invalidates capability probe cache across access token rotation", async () => {
    const { ConsumerSocketExecutionManager } =
      await import("../../packages/n8n-nodes-plug-database/nodes/PlugDatabase/socketCommandExecutor");
    const manager = new ConsumerSocketExecutionManager();
    const command = {
      jsonrpc: "2.0" as const,
      method: "client_token.getPolicy",
      id: "request-1",
      params: {
        client_token: "client-token",
      },
    };

    await manager.execute({
      session,
      agentId: "agent-1",
      command,
      responseMode: "aggregatedJson",
      timeoutMs: 5000,
      payloadFrameCompression: "default",
    });

    const rotatedSession: PlugSession = {
      ...session,
      accessToken: "access-2",
      refreshToken: "refresh-2",
      loginResponse: {
        ...session.loginResponse,
        accessToken: "access-2",
        refreshToken: "refresh-2",
      },
    };

    await manager.execute({
      session: rotatedSession,
      agentId: "agent-1",
      command: {
        ...command,
        id: "request-2",
      },
      responseMode: "aggregatedJson",
      timeoutMs: 5000,
      payloadFrameCompression: "default",
    });

    expect(probeEmitCount).toBe(2);
    // JWT rotation creates a new connection and invalidates its capability cache.
    expect(createdSockets).toHaveLength(2);
    manager.close();
  }, 15_000);

  it("should never downgrade read_only when the socket probe fails", async () => {
    suppressProbeResponse = true;
    const { createSocketCommandExecutor } =
      await import("../../packages/n8n-nodes-plug-database/nodes/PlugDatabase/socketCommandExecutor");
    const fallback = vi.fn();
    const executor = createSocketCommandExecutor(fallback);
    try {
      await expect(
        executor.execute({
          session,
          agentId: "fixture",
          command: {
            method: "sql.execute",
            id: "x",
            params: {
              sql: "SELECT 1",
              database: "fixture",
              client_token: "test",
              options: { read_only: true },
            },
          },
          responseMode: "aggregatedJson",
          timeoutMs: 500,
        }),
      ).rejects.toThrow(/fallback is disabled/);
      expect(fallback).not.toHaveBeenCalled();
    } finally {
      executor.close();
    }
  });

  it("falls back to relay when the capability probe does not get a response", async () => {
    suppressProbeResponse = true;
    const { createSocketCommandExecutor } =
      await import("../../packages/n8n-nodes-plug-database/nodes/PlugDatabase/socketCommandExecutor");
    const fallbackExecutor = vi.fn(async (input) => ({
      channel: "socket" as const,
      socketMode: "relay" as const,
      agentId: input.agentId,
      requestId: "relay-request-1",
      notification: false as const,
      conversationId: "conversation-1",
      accepted: {
        success: true as const,
        conversationId: "conversation-1",
        requestId: "relay-request-1",
      },
      connectionReady: {
        id: "socket-legacy-1",
        message: "ready",
        user: { id: "client-1" },
      },
      response: {
        type: "single" as const,
        success: true,
        item: {
          id: "rpc-1",
          success: true,
          result: {
            policy: "approved",
          },
        },
      },
      rawResponsePayload: {
        policy: "approved",
      },
      chunkPayloads: [],
      rawResponseFrame: {
        payload: {
          event: "relay:rpc.response",
        },
      },
      rawChunkFrames: [],
    }));
    const executor = createSocketCommandExecutor(fallbackExecutor);

    const result = await executor.execute({
      session,
      agentId: "agent-1",
      command: {
        jsonrpc: "2.0",
        method: "client_token.getPolicy",
        id: "request-1",
        params: {
          client_token: "client-token",
        },
      },
      responseMode: "aggregatedJson",
      timeoutMs: 500,
      payloadFrameCompression: "default",
    });

    expect(result.socketMode).toBe("relay");
    expect(fallbackExecutor).toHaveBeenCalledTimes(1);
    executor.close();
  });

  it("does not fall back to relay after agents:command times out (avoids double-execution)", async () => {
    commandResponseRequestId = "stale-request";
    const { createSocketCommandExecutor } =
      await import("../../packages/n8n-nodes-plug-database/nodes/PlugDatabase/socketCommandExecutor");
    const { PlugTimeoutError } =
      await import("../../packages/n8n-nodes-plug-database/generated/shared/contracts/errors");
    const fallbackExecutor = vi.fn();
    const executor = createSocketCommandExecutor(fallbackExecutor);

    await expect(
      executor.execute({
        session,
        agentId: "agent-1",
        command: {
          jsonrpc: "2.0",
          method: "client_token.getPolicy",
          id: "request-1",
          params: {
            client_token: "client-token",
          },
        },
        responseMode: "aggregatedJson",
        timeoutMs: 25,
        payloadFrameCompression: "default",
      }),
    ).rejects.toBeInstanceOf(PlugTimeoutError);

    expect(fallbackExecutor).not.toHaveBeenCalled();
    executor.close();
  }, 15_000);

  it("fails batch clearly when agents:command does not return a correlated response", async () => {
    suppressProbeResponse = true;
    suppressCommandResponse = true;
    const { createSocketCommandExecutor } =
      await import("../../packages/n8n-nodes-plug-database/nodes/PlugDatabase/socketCommandExecutor");
    const fallbackExecutor = vi.fn();
    const executor = createSocketCommandExecutor(fallbackExecutor);

    await expect(
      executor.execute({
        session,
        agentId: "agent-1",
        command: [
          {
            jsonrpc: "2.0",
            method: "client_token.getPolicy",
            id: "request-1",
            params: {
              client_token: "client-token",
            },
          },
        ],
        responseMode: "aggregatedJson",
        timeoutMs: 25,
        payloadFrameCompression: "default",
      }),
    ).rejects.toThrow(
      "Execute Batch over Socket requires a Plug server that returns correlated agents:command responses.",
    );
    expect(fallbackExecutor).not.toHaveBeenCalled();
    executor.close();
  }, 15_000);
});
