import { scheduleDeadline } from "../../generated/shared/utils/timers";
import { sleepMs } from "../../generated/shared/n8n/plugTransientRetry";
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
} from "../../generated/shared/socket/consumerCommandSession";
import { deriveSocketNamespaceUrl } from "../../generated/shared/utils/url";
import { createManagedSocketIoTransport } from "./managedSocketIoTransport";

const defaultCapabilityProbeTimeoutMs = 1_500;
const capabilityTtlMs = 60_000;
const capabilityProbeBackoffMinMs = 50;
const capabilityProbeBackoffJitterMs = 100;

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
          const probeResult = await executeConsumerCommand({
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
              maxBufferedBytes: 64 * 1024,
              maxBufferedChunkItems: 4,
              maxBufferedRows: 128,
            },
            requestServerTimings: input.requestServerTimings,
          });

          if (
            generation === this.cacheGeneration &&
            probeResult.channel === "socket" &&
            !probeResult.notification
          ) {
            this.agentStreamLimits.remember(
              input.agentId,
              probeResult.agentId,
              probeResult.rawResponsePayload,
            );
          }

          if (generation === this.cacheGeneration) {
            this.capability = "supported";
            this.capabilityCacheKey = capabilityKey;
            this.capabilityCheckedAtMs = Date.now();
          }
          plugLogger.info("transport.socket.capability_probe.supported", {
            socketMode: "agentsCommand",
            agentId: input.agentId,
            durationMs: Date.now() - probeStartedAt,
          });
          return true;
        } catch (error: unknown) {
          if (generation !== this.cacheGeneration) throw error;
          if (error instanceof PlugTimeoutError) {
            if (Array.isArray(input.command)) {
              this.managedTransport.markStale();
              this.managedTransport.dispose();
              plugLogger.warn("transport.socket.capability_probe.batch_timeout", {
                socketMode: "agentsCommand",
                agentId: input.agentId,
                durationMs: Date.now() - probeStartedAt,
              });
              throw new PlugValidationError(
                "Execute Batch over Socket requires a Plug server that returns correlated agents:command responses. Use REST or upgrade the server.",
              );
            }

            await sleepMs(nextProbeBackoffMs());
            this.capability = "unsupported";
            this.capabilityCacheKey = capabilityKey;
            this.capabilityCheckedAtMs = Date.now();
            this.managedTransport.markStale();
            // Deferred when other commands still hold the transport (parallel items).
            this.managedTransport.dispose();
            plugLogger.warn("transport.socket.capability_probe.fallback", {
              socketMode: "agentsCommand",
              agentId: input.agentId,
              durationMs: Date.now() - probeStartedAt,
              fallbackReason: "probe_timeout",
            });
            return false;
          }

          if (
            error instanceof PlugError &&
            error.code !== "SOCKET_CONNECT_ERROR" &&
            error.code !== "SOCKET_DISCONNECTED"
          ) {
            this.capability = "supported";
            this.capabilityCacheKey = capabilityKey;
            this.capabilityCheckedAtMs = Date.now();
          }

          throw error;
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
      const result = await executeConsumerCommand({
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
      this.assertOpen();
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
    } catch (error: unknown) {
      this.managedTransport.markStale();
      plugLogger.warn("transport.socket.manager.failed", {
        socketMode: "agentsCommand",
        agentId: input.agentId,
        durationMs: Date.now() - executionStartedAt,
        code: error instanceof PlugError ? error.code : undefined,
      });

      // Do not fall back to relay after agents:command was already emitted: the hub may
      // still complete the original request, and a second dispatch risks double-execution.
      if (error instanceof PlugTimeoutError && Array.isArray(input.command)) {
        throw new PlugValidationError(
          "Execute Batch over Socket requires a Plug server that returns correlated agents:command responses. Use REST or upgrade the server.",
        );
      }

      throw error;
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
