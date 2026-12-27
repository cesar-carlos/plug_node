import { scheduleDeadline } from "../../generated/shared/utils/timers";
import { defaultMaxBufferedBytes } from "../../generated/shared/socket/streamCommandSessionCommon";
import { sleepMs } from "../../generated/shared/n8n/plugTransientRetry";
import { requestsReadOnly } from "../../generated/shared/contracts/sqlOperation/readOnly";
import { AgentStreamLimitCache } from "../../generated/shared/socket/agentStreamLimitCache";
import { randomUUID } from "node:crypto";

import type { PlugSocketExecutor } from "../../generated/shared/n8n/plugClientExecution";
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  type PlugSocketImplementation,
} from "../../generated/shared/contracts/api";
import {
  PlugError,
  PlugTimeoutError,
  PlugValidationError,
} from "../../generated/shared/contracts/errors";
import { plugLogger } from "../../generated/shared/logging/plugLogger";
import {
  buildConsumerSocketCapabilityProbeCommand,
  executeConsumerCommand,
  type ConsumerSocketTransport,
  type ExecuteConsumerCommandInput,
} from "../../generated/shared/socket/consumerCommandSession";
import { deriveSocketNamespaceUrl } from "../../generated/shared/utils/url";
import { createManagedSocketIoTransport } from "./managedSocketIoTransport";

const defaultCapabilityProbeTimeoutMs = 1_500;
const capabilityTtlMs = 60_000;
const capabilityProbeBackoffMinMs = 50;
const capabilityProbeBackoffJitterMs = 100;

type ConsumerAttempt =
  | {
      readonly status: "completed";
      readonly result: Awaited<ReturnType<PlugSocketExecutor>>;
    }
  | { readonly status: "timeout"; readonly error: PlugTimeoutError }
  | { readonly status: "rejected"; readonly error: PlugError }
  | { readonly status: "unconfirmed"; readonly error: unknown };

// A server rejection confirms support. A failed connection gives no such evidence.
const attemptConsumerCommand = async (
  input: ExecuteConsumerCommandInput,
): Promise<ConsumerAttempt> => {
  try {
    return { status: "completed", result: await executeConsumerCommand(input) };
  } catch (error: unknown) {
    if (error instanceof PlugTimeoutError) return { status: "timeout", error };
    if (
      error instanceof PlugError &&
      error.code !== "SOCKET_CONNECT_ERROR" &&
      error.code !== "SOCKET_DISCONNECTED"
    ) {
      return { status: "rejected", error };
    }
    return { status: "unconfirmed", error };
  }
};

const batchTimeoutError = (): PlugValidationError =>
  new PlugValidationError(
    "Execute Batch over Socket requires a Plug server that returns correlated agents:command responses. Use REST or upgrade the server.",
  );

const nextProbeBackoffMs = (): number =>
  capabilityProbeBackoffMinMs +
  Math.floor(Math.random() * capabilityProbeBackoffJitterMs);

const buildRelayFallbackInput = (
  input: Parameters<PlugSocketExecutor>[0],
): Parameters<PlugSocketExecutor>[0] => {
  if (Array.isArray(input.command)) {
    return input;
  }

  return {
    ...input,
    command: {
      ...input.command,
      id: randomUUID(),
    },
  };
};

const readSingleCommandId = (
  command: Parameters<PlugSocketExecutor>[0]["command"],
): string | undefined => {
  if (Array.isArray(command)) {
    return undefined;
  }

  const commandId = command.id;
  return typeof commandId === "string" && commandId.trim() !== "" ? commandId : undefined;
};

const logRelayFallback = (
  input: Parameters<PlugSocketExecutor>[0],
  relayInput: Parameters<PlugSocketExecutor>[0],
): void => {
  plugLogger.warn("transport.socket.manager.relay_fallback", {
    socketMode: "relay",
    agentId: input.agentId,
    fallbackReason: "probe_timeout",
    originalCommandId: readSingleCommandId(input.command),
    relayCommandId: readSingleCommandId(relayInput.command),
  });
};

export class ConsumerSocketExecutionManager {
  private readonly managedTransport = createManagedSocketIoTransport({
    socketMode: "agentsCommand",
    logEventKey: "manager",
    onDispose: () => {
      this.cacheGeneration++;
      this.probeGeneration++;
      this.capability = "unknown";
      this.capabilityProbeInFlight = undefined;
      this.capabilityCacheKey = undefined;
      this.capabilityCheckedAtMs = 0;
      this.agentStreamLimits.clear();
    },
    onIdentityChanged: () => {
      this.cacheGeneration++;
      this.capability = "unknown";
      this.capabilityCheckedAtMs = 0;
      this.agentStreamLimits.clear();
    },
  });

  private cacheGeneration = 0;
  private probeGeneration = 0;
  private closed = false;

  private assertOpen(): void {
    if (this.closed)
      throw new PlugValidationError("Consumer execution manager is closed.");
  }

  private capability: "unknown" | "supported" | "unsupported" = "unknown";

  private capabilityProbeInFlight?: Promise<boolean>;

  private capabilityCacheKey?: string;

  private capabilityCheckedAtMs = 0;

  private readonly agentStreamLimits = new AgentStreamLimitCache();

  private ensureTransport(baseUrl: string, accessToken: string): ConsumerSocketTransport {
    const transport = this.managedTransport.ensureTransport(baseUrl, accessToken);
    const namespaceUrl = deriveSocketNamespaceUrl(baseUrl, "/consumers");

    if (
      this.capabilityCacheKey === undefined ||
      this.capabilityCacheKey !== namespaceUrl
    ) {
      this.capability = "unknown";
      this.capabilityCacheKey = namespaceUrl;
      this.capabilityCheckedAtMs = 0;
      this.agentStreamLimits.clear();
    }

    return transport as ConsumerSocketTransport;
  }

  private async probeAgentsCommandCapability(
    input: Parameters<PlugSocketExecutor>[0],
  ): Promise<boolean> {
    const currentTransport = this.ensureTransport(
      input.session.credentials.baseUrl,
      input.session.accessToken,
    );
    const namespaceUrl = deriveSocketNamespaceUrl(
      input.session.credentials.baseUrl,
      "/consumers",
    );
    const capabilityKey = namespaceUrl;
    const cacheFresh =
      this.capabilityCacheKey === capabilityKey &&
      Date.now() - this.capabilityCheckedAtMs < capabilityTtlMs;

    if (this.capability === "supported" && cacheFresh) {
      return true;
    }

    if (
      this.capability === "unsupported" &&
      cacheFresh &&
      !Array.isArray(input.command)
    ) {
      return false;
    }

    if (!this.capabilityProbeInFlight) {
      const transport = currentTransport;
      const generation = this.cacheGeneration;
      const probeGeneration = ++this.probeGeneration;
      const probeStartedAt = Date.now();
      const probeTimeoutMs = Math.max(
        250,
        Math.min(
          input.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
          defaultCapabilityProbeTimeoutMs,
        ),
      );
      const probeAbort = new AbortController();
      const cancelProbe = scheduleDeadline(() => probeAbort.abort(), probeTimeoutMs, {
        unref: true,
      });

      const probe: Promise<boolean> = (async () => {
        this.managedTransport.acquire();
        try {
          const attempt = await attemptConsumerCommand({
            transport,
            session: input.session,
            agentId: input.agentId,
            command: buildConsumerSocketCapabilityProbeCommand(),
            timeoutMs: probeTimeoutMs,
            signal: probeAbort.signal,
            payloadFrameCompression: "default",
            payloadFrameSigning: input.payloadFrameSigning,
            responseMode: "aggregatedJson",
            bufferLimits: {
              // A correlated probe now receives the complete OpenRPC document.
              maxBufferedBytes: defaultMaxBufferedBytes,
              maxBufferedChunkItems: 4,
              maxBufferedRows: 128,
            },
            requestServerTimings: input.requestServerTimings,
          });

          if (
            generation === this.cacheGeneration &&
            (attempt.status === "completed" || attempt.status === "rejected")
          ) {
            if (
              attempt.status === "completed" &&
              attempt.result.channel === "socket" &&
              !attempt.result.notification
            ) {
              this.agentStreamLimits.remember(
                input.agentId,
                attempt.result.agentId,
                attempt.result.rawResponsePayload,
              );
            }
            this.capability = "supported";
            this.capabilityCacheKey = capabilityKey;
            this.capabilityCheckedAtMs = Date.now();
          }

          if (attempt.status === "completed") {
            plugLogger.info("transport.socket.capability_probe.supported", {
              socketMode: "agentsCommand",
              agentId: input.agentId,
              durationMs: Date.now() - probeStartedAt,
            });
            return true;
          }

          if (attempt.status !== "timeout" || generation !== this.cacheGeneration) {
            throw attempt.error;
          }

          const batch = Array.isArray(input.command);
          if (!batch) {
            await sleepMs(nextProbeBackoffMs());
            this.capability = "unsupported";
            this.capabilityCacheKey = capabilityKey;
            this.capabilityCheckedAtMs = Date.now();
          }
          this.managedTransport.markStale();
          // Deferred when other commands still hold the transport (parallel items).
          this.managedTransport.dispose();
          if (batch) {
            plugLogger.warn("transport.socket.capability_probe.batch_timeout", {
              socketMode: "agentsCommand",
              agentId: input.agentId,
              durationMs: Date.now() - probeStartedAt,
            });
            throw batchTimeoutError();
          }
          plugLogger.warn("transport.socket.capability_probe.fallback", {
            socketMode: "agentsCommand",
            agentId: input.agentId,
            durationMs: Date.now() - probeStartedAt,
            fallbackReason: "probe_timeout",
          });
          return false;
        } finally {
          cancelProbe();
          this.managedTransport.release();
          if (this.probeGeneration === probeGeneration)
            this.capabilityProbeInFlight = undefined;
        }
      })();
      this.capabilityProbeInFlight = probe;
    }

    return this.capabilityProbeInFlight;
  }

  async execute(
    input: Parameters<PlugSocketExecutor>[0],
    options?: {
      readonly fallbackExecutor?: PlugSocketExecutor;
      readonly preferredSocketMode?: PlugSocketImplementation;
    },
  ): Promise<Awaited<ReturnType<PlugSocketExecutor>>> {
    this.assertOpen();
    const preferredSocketMode = options?.preferredSocketMode ?? "agentsCommand";
    if (preferredSocketMode === "relay") {
      if (!options?.fallbackExecutor) {
        throw new PlugValidationError("Socket relay executor is not available.");
      }

      return options.fallbackExecutor(input);
    }

    const capabilitySupported = await this.probeAgentsCommandCapability(input);
    this.assertOpen();
    if (!capabilitySupported) {
      if (!Array.isArray(input.command) && requestsReadOnly(input.command))
        throw new PlugValidationError(
          "Read Only requires the selected Socket transport. Relay fallback is disabled.",
        );
      if (Array.isArray(input.command)) {
        throw new PlugValidationError(
          "This Plug server does not support the socket batch transport required for Execute Batch. Use REST or upgrade the server.",
        );
      }

      if (!options?.fallbackExecutor) {
        throw new PlugValidationError(
          "This Plug server does not support the preferred consumer socket transport.",
        );
      }

      plugLogger.warn("transport.socket.capability_probe.using_relay", {
        socketMode: "relay",
        agentId: input.agentId,
      });
      const relayInput = buildRelayFallbackInput(input);
      logRelayFallback(input, relayInput);
      this.managedTransport.dispose();
      return options.fallbackExecutor(relayInput);
    }

    const transport = this.ensureTransport(
      input.session.credentials.baseUrl,
      input.session.accessToken,
    );
    const executionStartedAt = Date.now();
    const generation = this.cacheGeneration;

    this.managedTransport.acquire();
    try {
      const attempt = await attemptConsumerCommand({
        transport,
        session: input.session,
        agentId: input.agentId,
        command: input.command,
        timeoutMs: input.timeoutMs,
        payloadFrameCompression: input.payloadFrameCompression,
        payloadFrameSigning: input.payloadFrameSigning,
        responseMode: input.responseMode,
        bufferLimits: input.bufferLimits,
        streamPullWindowSize: input.streamPullWindowSize,
        requestServerTimings: input.requestServerTimings,
        ...this.agentStreamLimits.get(input.agentId),
      });
      if (attempt.status !== "completed") {
        this.managedTransport.markStale();
        plugLogger.warn("transport.socket.manager.failed", {
          socketMode: "agentsCommand",
          agentId: input.agentId,
          durationMs: Date.now() - executionStartedAt,
          code: attempt.error instanceof PlugError ? attempt.error.code : undefined,
        });
        // Never replay on relay after dispatch. The hub may still complete the request.
        if (attempt.status === "timeout" && Array.isArray(input.command)) {
          throw batchTimeoutError();
        }
        throw attempt.error;
      }

      this.assertOpen();
      const { result } = attempt;
      if (
        generation === this.cacheGeneration &&
        result.channel === "socket" &&
        !result.notification
      )
        this.agentStreamLimits.remember(
          input.agentId,
          result.agentId,
          result.rawResponsePayload,
        );
      plugLogger.info("transport.socket.manager.completed", {
        socketMode: "agentsCommand",
        agentId: input.agentId,
        requestId: result.requestId,
        durationMs: Date.now() - executionStartedAt,
      });
      return result;
    } finally {
      this.managedTransport.release();
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.managedTransport.close();
  }
}

export const createSocketCommandExecutor = (
  fallbackExecutor?: PlugSocketExecutor,
): {
  readonly execute: PlugSocketExecutor;
  readonly close: () => void;
} => {
  const manager = new ConsumerSocketExecutionManager();

  return {
    execute: (input) =>
      manager.execute(input, {
        fallbackExecutor,
      }),
    close: () => manager.close(),
  };
};
