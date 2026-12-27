import { registerSocketCommand } from "./socketEventDispatcher";
import { checkReadOnlyDispatch } from "../contracts/sqlOperation/readOnly";
import { resolveCommandTimeoutPolicy } from "./commandTimeoutPolicy";
import { randomUUID } from "node:crypto";

import type {
  PlugCommandTransportResult,
  SocketCommandRuntimeMetrics,
} from "../contracts/api";
import { plugLogger } from "../logging/plugLogger";
import { normalizeRpcPayload } from "../output/rpcNormalization";
import { encodePayloadFrameAsync } from "./payloadFrameCodec";
import {
  relayConnectionReadyEvent,
  relayConversationEndEvent,
  relayConversationStartEvent,
  relayConversationStartedEvent,
  relayRpcAcceptedEvent,
  relayRpcRequestEvent,
} from "./relaySessionConstants";
import { createRelayControlError } from "./relaySessionErrors";
import {
  assertRelayAcceptedPayload,
  ensureRelayCompatibleCommand,
  extractServerTimings,
  normalizeRelayConnectionReady,
  normalizeRelayConversationStarted,
  normalizeRelayAcceptedPayload,
} from "./relaySessionNormalization";
import { waitForRelaySingleEvent } from "./relaySessionWait";
import { waitForRelayStreamAggregation } from "./relayStreamAggregation";
import type { ExecuteRelayCommandInput } from "./relaySessionTypes";
import { resolveAdaptiveStreamPullWindowSize } from "./streamPullWindowPolicy";
import { resolveSocketBufferLimits } from "./streamCommandSessionCommon";

export type { ExecuteRelayCommandInput, RelaySocketTransport } from "./relaySessionTypes";

const buildSyntheticAcceptedState = (
  conversationId: string,
  clientRequestId: string,
): import("../contracts/api").RelayRpcAcceptedSuccessPayload => ({
  success: true,
  conversationId,
  requestId: clientRequestId,
  clientRequestId,
});

const waitForRelayAcceptedFailure = (
  transport: ExecuteRelayCommandInput["transport"],
): { readonly promise: Promise<never>; readonly cancel: () => void } => {
  let handleAccepted: ((payload: unknown) => void) | undefined;

  const cancel = (): void => {
    if (handleAccepted) {
      transport.off(relayRpcAcceptedEvent, handleAccepted);
      handleAccepted = undefined;
    }
  };

  const promise = new Promise<never>((_, reject) => {
    handleAccepted = (payload: unknown): void => {
      cancel();
      try {
        assertRelayAcceptedPayload(normalizeRelayAcceptedPayload(payload));
      } catch (error: unknown) {
        reject(error);
      }
    };

    transport.on(relayRpcAcceptedEvent, handleAccepted);
  });

  return { promise, cancel };
};

export const executeRelayCommand = async (
  input: ExecuteRelayCommandInput,
): Promise<PlugCommandTransportResult> => {
  input.signal?.throwIfAborted();
  const timeouts = resolveCommandTimeoutPolicy({
    timeoutMs: input.timeoutMs,
    command: input.command,
  });
  const limits = resolveSocketBufferLimits(input.bufferLimits);
  checkReadOnlyDispatch(input.command);
  const command = ensureRelayCompatibleCommand(input.command);
  const clientRequestId = String(command.id);
  const wireSession = registerSocketCommand({
    transport: input.transport,
    ids: [clientRequestId],
    agentId: input.agentId,
    conversationId: input.reusedConversationId,
    signing: input.payloadFrameSigning,
    bufferLimits: input.bufferLimits,
  });
  const lifetimeAbort = new AbortController();
  const signal = input.signal
    ? AbortSignal.any([input.signal, lifetimeAbort.signal])
    : lifetimeAbort.signal;
  input = {
    ...input,
    transport: wireSession.transport,
    payloadFrameSigning: wireSession.signing,
    signal,
  };
  let conversationId: string | undefined = input.reusedConversationId;
  const managedTransport = input.managedTransport === true;
  const fastPath = input.fastPath === true;
  const commandStartMs = Date.now();
  let commandSucceeded = false;
  let connectionReady: import("../contracts/api").RelayConnectionReadyPayload | undefined;

  try {
    const readyPromise = input.transport.connected
      ? undefined
      : waitForRelaySingleEvent(
          input.transport,
          relayConnectionReadyEvent,
          timeouts.connectTimeoutMs,
          (payload) => normalizeRelayConnectionReady(payload, input.payloadFrameSigning),
          signal,
        );
    // A synchronous connect failure must still observe the cancelled waiter.
    void readyPromise?.catch(() => undefined);
    if (!managedTransport || !input.transport.connected) input.transport.connect();
    connectionReady = await readyPromise;
    const streamPullWindowSize = resolveAdaptiveStreamPullWindowSize({
      configured: input.streamPullWindowSize,
      agentRecommended: input.agentRecommendedStreamPullWindowSize,
      agentMax: input.agentMaxStreamPullWindowSize,
    });
    plugLogger.debug("transport.socket.connected", {
      agentId: input.agentId,
      ...(connectionReady ? { socketId: connectionReady.id } : { reused: true }),
    });

    signal.throwIfAborted();
    if (!conversationId) {
      const conversationPromise = waitForRelaySingleEvent(
        input.transport,
        relayConversationStartedEvent,
        timeouts.commandTimeoutMs,
        normalizeRelayConversationStarted,
        signal,
      );
      input.transport.emit(relayConversationStartEvent, {
        requestId: randomUUID(),
        agentId: input.agentId,
      });
      const conversation = await conversationPromise;
      if (!conversation.success || !conversation.conversationId) {
        throw createRelayControlError({
          code: conversation.error?.code ?? "RELAY_CONVERSATION_START_FAILED",
          message: conversation.error?.message ?? "Failed to start relay conversation",
          statusCode: conversation.error?.statusCode,
          retryAfterMs: conversation.error?.retryAfterMs,
        });
      }

      conversationId = conversation.conversationId;
      plugLogger.debug("transport.socket.conversation_started", {
        agentId: input.agentId,
        conversationId,
      });
    } else {
      plugLogger.debug("transport.socket.conversation_reused", {
        agentId: input.agentId,
        conversationId,
      });
    }

    const outboundFrame = await encodePayloadFrameAsync(command, {
      requestId: clientRequestId,
      compression: input.payloadFrameCompression ?? "default",
      signing: input.payloadFrameSigning,
      omitTraceId: true,
    });

    signal.throwIfAborted();

    const acceptedStatePromise = fastPath
      ? Promise.resolve(buildSyntheticAcceptedState(conversationId, clientRequestId))
      : waitForRelaySingleEvent(
          input.transport,
          relayRpcAcceptedEvent,
          timeouts.commandTimeoutMs,
          normalizeRelayAcceptedPayload,
          signal,
        ).then((payload) => assertRelayAcceptedPayload(payload));

    const streamAggregationPromise = waitForRelayStreamAggregation({
      agentId: input.agentId,
      transport: input.transport,
      canReceive: wireSession.canReceive,
      drainDelivery: wireSession.drain,
      signal,
      conversationId,
      clientRequestId,
      acceptedStatePromise,
      responseMode: input.responseMode,
      payloadFrameSigning: input.payloadFrameSigning,
      streamPullWindowSize,
      fastPath,
      timeouts,
      limits,
    });

    const relayFailureWaiter = fastPath
      ? waitForRelayAcceptedFailure(input.transport)
      : undefined;

    input.transport.emit(relayRpcRequestEvent, {
      conversationId,
      frame: outboundFrame,
      ...(input.payloadFrameCompression !== undefined
        ? { payloadFrameCompression: input.payloadFrameCompression }
        : {}),
      ...(input.requestServerTimings === true ? { requestServerTimings: true } : {}),
      ...(fastPath ? { fastPath: true } : {}),
      timeoutMs: timeouts.hubWaitTimeoutMs,
    });

    try {
      const streamOutcome = await Promise.race(
        relayFailureWaiter
          ? [streamAggregationPromise, relayFailureWaiter.promise]
          : [
              streamAggregationPromise,
              acceptedStatePromise.then(
                () =>
                  new Promise<Awaited<typeof streamAggregationPromise>>(() => {
                    // Accepted succeeded; stream aggregation resolves the command.
                  }),
                (error: unknown) => Promise.reject(error),
              ),
            ],
      );

      let accepted = await acceptedStatePromise;

      if (fastPath) {
        const hubRequestId = streamOutcome.result.responseFrame.requestId;
        if (typeof hubRequestId === "string" && hubRequestId.trim() !== "") {
          accepted = {
            ...accepted,
            requestId: hubRequestId,
          };
        }
      }

      const {
        result: finalResponse,
        metrics: streamMetrics,
        chunkPayloads,
        rawChunkFrames,
        rawCompleteFrame,
      } = streamOutcome;

      if (!fastPath || accepted.deduplicated || accepted.inFlight) {
        if (accepted.inFlight) {
          plugLogger.info("transport.socket.request_accepted.in_flight", {
            agentId: input.agentId,
            conversationId,
            requestId: accepted.requestId,
            clientRequestId: accepted.clientRequestId,
          });
        }
        if (accepted.deduplicated) {
          plugLogger.info("transport.socket.request_accepted.deduplicated", {
            agentId: input.agentId,
            conversationId,
            requestId: accepted.requestId,
            clientRequestId: accepted.clientRequestId,
            replayed: accepted.replayed,
          });
        }
      }

      const serverTimings = extractServerTimings(finalResponse.responsePayload);

      const buildMetrics = (): SocketCommandRuntimeMetrics => ({
        ...wireSession.metrics(),
        ignoredCommandResponses: streamMetrics.ignoredResponses,
        ignoredStreamChunks: streamMetrics.ignoredChunks,
        ignoredStreamCompletes: streamMetrics.ignoredCompletes,
        ignoredStreamPullResponses: 0,
        streamPullRequests: streamMetrics.pullCount,
        streamChunks: streamMetrics.chunkCount,
        bufferedBytes: streamMetrics.bufferedBytes,
        bufferedRows: streamMetrics.bufferedRows,
        ...(serverTimings ? { serverTimings } : {}),
        ...(fastPath ? { fastPath: true } : {}),
        ...(input.requestServerTimings === true ? { requestServerTimings: true } : {}),
      });

      plugLogger.debug("transport.socket.request_accepted", {
        agentId: input.agentId,
        conversationId,
        requestId: accepted.requestId,
        clientRequestId: accepted.clientRequestId,
        deduplicated: accepted.deduplicated,
        replayed: accepted.replayed,
        inFlight: accepted.inFlight,
        fastPath,
        requestServerTimings: input.requestServerTimings === true,
        chunkCount: streamMetrics.chunkCount,
        bufferedBytes: streamMetrics.bufferedBytes,
        bufferedRows: streamMetrics.bufferedRows,
        ...(serverTimings ? { serverTimings } : {}),
      });
      const connectedAfterMs = Date.now() - commandStartMs;

      const result: PlugCommandTransportResult = {
        channel: "socket",
        socketMode: "relay",
        agentId: input.agentId,
        requestId: accepted.requestId,
        notification: false,
        conversationId,
        accepted: fastPath ? undefined : accepted,
        ...(connectionReady ? { connectionReady } : {}),
        response: normalizeRpcPayload(finalResponse.responsePayload),
        rawResponsePayload: finalResponse.responsePayload,
        chunkPayloads,
        completePayload: finalResponse.completePayload,
        rawResponseFrame: finalResponse.responseFrame,
        rawChunkFrames,
        rawCompleteFrame: rawCompleteFrame ?? finalResponse.completeFrame,
        metrics: buildMetrics(),
        executionMetrics: {
          connectedAfterMs,
          ...(serverTimings ? { serverTimings } : {}),
        },
      };
      commandSucceeded = true;
      return result;
    } finally {
      relayFailureWaiter?.cancel();
    }
  } finally {
    // Keep conversation open across managed reuse only after success.
    // Failed commands must end so agent stream capacity is released.
    if (conversationId && (input.skipConversationEnd !== true || !commandSucceeded)) {
      input.transport.emit(relayConversationEndEvent, { conversationId });
    }
    if (!managedTransport) {
      input.transport.disconnect();
    }
    lifetimeAbort.abort();
    wireSession.dispose();
  }
};
