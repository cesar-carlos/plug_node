import {
  isSocketAggregatedResponseMode,
  type JsonObject,
  type NormalizedAgentRpcResponse,
  type NormalizedRpcBatchResponse,
  type NormalizedRpcSingleResponse,
  type PlugCommandTransportResult,
  type PlugResponseMode,
} from "../contracts/api";
import { PlugError } from "../contracts/errors";
import { legacyColumnMetadata } from "../contracts/sqlOperation/schema";
import { ensureSuccessfulNormalizedResponse } from "./rpcNormalization";
import { isRecord } from "../utils/json";

const readTransportExecutionMetrics = (
  result: PlugCommandTransportResult,
): JsonObject | undefined => {
  if (result.notification) {
    return undefined;
  }

  if (!("executionMetrics" in result) || !result.executionMetrics) {
    return undefined;
  }

  const metrics = result.executionMetrics;
  const transport: JsonObject = {};

  if (typeof metrics.attemptCount === "number") {
    transport.attemptCount = metrics.attemptCount;
  }

  if (typeof metrics.lastRetryDelayMs === "number") {
    transport.lastRetryDelayMs = metrics.lastRetryDelayMs;
  }

  if (typeof metrics.connectedAfterMs === "number") {
    transport.connectedAfterMs = metrics.connectedAfterMs;
  }

  if (metrics.serverTimings) {
    transport.serverTimings = metrics.serverTimings;
  }

  return Object.keys(transport).length > 0 ? transport : undefined;
};

const toMetadata = (
  result: PlugCommandTransportResult,
): JsonObject & { transport?: JsonObject } => {
  const transportMetrics = readTransportExecutionMetrics(result);

  return {
    channel: result.channel,
    agentId: result.agentId,
    requestId: result.requestId,
    ...(transportMetrics ? { transport: transportMetrics } : {}),
    ...(result.channel === "socket"
      ? {
          socketMode: result.socketMode,
          ...("conversationId" in result && result.conversationId
            ? { conversationId: result.conversationId }
            : {}),
          ...("accepted" in result && result.accepted
            ? {
                clientRequestId: result.accepted.clientRequestId,
                deduplicated: result.accepted.deduplicated,
                replayed: result.accepted.replayed,
                inFlight: result.accepted.inFlight,
              }
            : {}),
          ...(result.metrics ? { metrics: result.metrics } : {}),
        }
      : {}),
  };
};

const aggregateSocketSqlStream = (
  response: NormalizedAgentRpcResponse,
  chunkPayloads: JsonObject[],
): NormalizedAgentRpcResponse => {
  if (
    response.type !== "single" ||
    !response.item.success ||
    !isRecord(response.item.result)
  ) {
    return response;
  }

  if (typeof response.item.result.stream_id !== "string") {
    return response;
  }

  const { stream_id: streamId, ...resultWithoutStreamId } = response.item.result;
  void streamId;
  const rows = Array.isArray(resultWithoutStreamId.rows)
    ? [...(resultWithoutStreamId.rows as unknown[])]
    : [];
  chunkPayloads.forEach((chunk) => {
    if (Array.isArray(chunk.rows)) {
      chunk.rows.forEach((row) => rows.push(row));
    }
  });

  return {
    ...response,
    item: {
      ...response.item,
      result: {
        ...resultWithoutStreamId,
        rows,
      },
    },
  };
};

const assertSocketStreamCompletedSuccessfully = (completePayload?: JsonObject): void => {
  const status = completePayload?.terminal_status;
  if (status !== "aborted" && status !== "error") {
    return;
  }

  throw new PlugError(
    status === "aborted"
      ? "The socket SQL stream was aborted before completion."
      : "The socket SQL stream ended with an error.",
    {
      code: status === "aborted" ? "SOCKET_STREAM_ABORTED" : "SOCKET_STREAM_ERROR",
      description:
        "Try again or reduce the query size. Large socket streams may need pagination or lower Max Rows.",
      details: { completePayload },
    },
  );
};

export const LARGE_AGGREGATED_JSON_ROW_THRESHOLD = 1000;

const withOptionalMetadata = (
  includeMetadata: boolean,
  metadata: JsonObject,
): { __plug?: JsonObject } => (includeMetadata ? { __plug: metadata } : {});

// Attach column evidence only to the first item to avoid multiplying wide schemas by row count.
const columnEvidence = (result: unknown): JsonObject => {
  if (
    !isRecord(result) ||
    !Array.isArray(result.column_metadata) ||
    result.column_metadata.length > 1024
  )
    return {};
  const parsed = legacyColumnMetadata.safeParse(result.column_metadata);
  return parsed.success ? { column_metadata: parsed.data } : {};
};

const buildSingleSuccessItems = (
  response: NormalizedRpcSingleResponse,
  metadata: JsonObject,
  includeMetadata: boolean,
  responseMode: PlugResponseMode,
  autoPerformanceHints = false,
): JsonObject[] => {
  const resultPayload = response.item.result;

  if (isRecord(resultPayload)) {
    const rows = resultPayload.rows;
    const evidence = includeMetadata ? columnEvidence(resultPayload) : {};
    const hasRowsArray = Array.isArray(rows);
    const explicitRowCount = resultPayload.row_count ?? resultPayload.rowCount;
    const isEmptyAggregatedResult =
      isSocketAggregatedResponseMode(responseMode) &&
      ((hasRowsArray && rows.length === 0) || (!hasRowsArray && explicitRowCount === 0));

    if (isEmptyAggregatedResult) {
      return [
        {
          rowCount: 0,
          rows: hasRowsArray ? rows : [],
          ...withOptionalMetadata(includeMetadata, {
            ...metadata,
            ...evidence,
            emptyResult: true,
          }),
        },
      ];
    }

    if (hasRowsArray) {
      const promoteToSingleItem =
        responseMode === "aggregatedSingleItem" ||
        (responseMode === "aggregatedJson" &&
          autoPerformanceHints &&
          rows.length > LARGE_AGGREGATED_JSON_ROW_THRESHOLD);

      if (promoteToSingleItem) {
        const rowCount =
          typeof explicitRowCount === "number" ? explicitRowCount : rows.length;

        return [
          {
            rowCount,
            rows,
            ...withOptionalMetadata(includeMetadata, {
              ...metadata,
              ...evidence,
              ...(responseMode === "aggregatedJson"
                ? { promotedToSingleItem: true }
                : {}),
            }),
          },
        ];
      }

      return rows.map((row, index) => {
        const item: JsonObject = isRecord(row) ? { ...row } : { value: row };
        if (includeMetadata) {
          item.__plug = {
            ...metadata,
            ...(index === 0 ? evidence : {}),
            rowIndex: index,
          };
        }
        return item;
      });
    }
  }

  return [
    {
      ...withOptionalMetadata(includeMetadata, metadata),
      result: resultPayload,
      ...(response.item.api_version ? { apiVersion: response.item.api_version } : {}),
    },
  ];
};

const buildBatchSuccessItems = (
  response: NormalizedRpcBatchResponse,
  metadata: JsonObject,
  includeMetadata: boolean,
): JsonObject[] => [
  {
    ...withOptionalMetadata(includeMetadata, metadata),
    response,
  },
];

export const buildNodeOutputItems = (
  result: PlugCommandTransportResult,
  responseMode: PlugResponseMode,
  includeMetadata = true,
  autoPerformanceHints = false,
): JsonObject[] => {
  if (result.notification) {
    return [
      {
        ...withOptionalMetadata(includeMetadata, toMetadata(result)),
        notification: true,
        acceptedCommands: result.acceptedCommands,
      },
    ];
  }

  if (result.channel === "socket") {
    assertSocketStreamCompletedSuccessfully(result.completePayload);
  }

  const response =
    result.channel === "socket" && responseMode !== "chunkItems"
      ? aggregateSocketSqlStream(result.response, result.chunkPayloads)
      : result.channel === "socket"
        ? result.response
        : result.response;

  if (responseMode === "rawJsonRpc") {
    return [
      {
        ...withOptionalMetadata(includeMetadata, toMetadata(result)),
        response,
        ...(result.channel === "socket"
          ? {
              rawResponsePayload: result.rawResponsePayload,
              chunkPayloads: result.chunkPayloads,
              completePayload: result.completePayload,
            }
          : {}),
      },
    ];
  }

  if (responseMode === "chunkItems" && result.channel === "socket") {
    if (!includeMetadata || result.chunkPayloads.length === 0) {
      return result.chunkPayloads.map((chunk) => ({ chunk }));
    }
    const metadata = toMetadata(result);
    return result.chunkPayloads.map((chunk, chunkIndex) => ({
      __plug: {
        ...metadata,
        ...(chunkIndex === 0 && response.type === "single"
          ? columnEvidence(response.item.result)
          : {}),
        ...(metadata.transport ? { transport: { ...metadata.transport } } : {}),
        chunkIndex,
      },
      chunk,
    }));
  }

  const successfulResponse = ensureSuccessfulNormalizedResponse(response, {
    agentId: result.agentId,
    requestId: result.requestId,
  });

  if (successfulResponse.type === "single") {
    return buildSingleSuccessItems(
      successfulResponse,
      toMetadata(result),
      includeMetadata,
      responseMode,
      autoPerformanceHints,
    );
  }

  return buildBatchSuccessItems(successfulResponse, toMetadata(result), includeMetadata);
};
