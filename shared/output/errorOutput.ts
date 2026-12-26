import { PlugError } from "../contracts/errors";
import { isRecord } from "../utils/json";
import {
  createFeatureUnavailableError,
  featureUnavailablePresentation,
} from "../contracts/featureAvailability";

const compactRecord = (value: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(value).filter(([, entryValue]) => entryValue !== undefined),
  );

const resolveReasonDescription = (error: PlugError): string | undefined => {
  if (error.description) {
    return error.description;
  }

  const details = error.details;
  if (!isRecord(details)) {
    return undefined;
  }

  const reason = details.reason;
  if (typeof reason !== "string") {
    return undefined;
  }

  switch (reason) {
    case "replay_detected":
      return "This command id was already used recently. Run the node again to send a new request.";
    case "agent_disconnected_at_dispatch":
    case "agent_offline":
      return "The agent is offline. Wait until it reconnects, then run the node again.";
    case "method_not_found":
      return "This Plug server does not support the requested operation. Check the node version and server capabilities.";
    case "rate_limited":
      return "Plug rate limited this request. Wait before trying again.";
    default:
      return undefined;
  }
};

/** Strips internal Plug fields before surfacing errors to n8n operators. */
export const toNodeFacingError = (error: unknown): Error | string => {
  if (error instanceof PlugError) {
    const availability = createFeatureUnavailableError(error.code, error.details, {
      statusCode: error.statusCode,
      correlationId: error.correlationId,
    });
    if (availability) return availability;
    if (error.code === "SERVICE_UNAVAILABLE" && error.details?.outcomeUnknown === true) {
      return new PlugError(error.message, {
        code: error.code,
        statusCode: error.statusCode,
        correlationId: error.correlationId,
        retryable: false,
        description: "The command outcome is unknown. Check its status before retrying.",
        details: {
          outcomeUnknown: true,
          ...(error.details.commandDispatched === true
            ? { commandDispatched: true }
            : {}),
        },
      });
    }
    return new PlugError(error.message, {
      code: error.code,
      statusCode: error.statusCode,
      correlationId: error.correlationId,
      retryable: error.retryable,
      retryAfterSeconds: error.retryAfterSeconds,
      description: resolveReasonDescription(error) ?? error.description,
      authRelated: error.authRelated,
      ...(error.details?.outcome_unknown !== undefined ||
      error.details?.effects_possible !== undefined
        ? { details: actionIoErrorDetails(error.details) }
        : {}),
    });
  }

  if (error instanceof Error || typeof error === "string") {
    return error;
  }

  if (isRecord(error)) {
    return JSON.stringify(error);
  }

  return new Error("Unknown error");
};

export const serializeErrorForContinueOnFail = (
  error: unknown,
): Record<string, unknown> => {
  const technicalMessage =
    error instanceof PlugError &&
    !featureUnavailablePresentation(error.code, error.details)
      ? error.technicalMessage
      : undefined;
  const nodeFacing = toNodeFacingError(error);
  if (nodeFacing instanceof PlugError) {
    return compactRecord({
      message: nodeFacing.message,
      description: nodeFacing.description,
      technicalMessage,
      code: nodeFacing.code,
      statusCode: nodeFacing.statusCode,
      correlationId: nodeFacing.correlationId,
      retryable: nodeFacing.retryable,
      retryAfterSeconds: nodeFacing.retryAfterSeconds,
      ...(nodeFacing.details ? { details: nodeFacing.details } : {}),
    });
  }

  if (nodeFacing instanceof Error) {
    return compactRecord({
      message: nodeFacing.message,
      name: nodeFacing.name,
    });
  }

  if (typeof nodeFacing === "string") {
    return { message: nodeFacing };
  }

  return {
    message: "Unknown error",
  };
};
import { actionIoErrorDetails } from "../contracts/actionIo/errorDetails";
