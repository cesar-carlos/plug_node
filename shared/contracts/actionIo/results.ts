import {
  actionExecutionResultSchema,
  actionValidateRunResultSchema,
  actionCancelResultSchema,
  actionInputReceiptSchema,
  actionIoPageSchema,
  actionFindResultSchema,
  actionListResultSchema,
} from "./execution";
import {
  matchesActionIoExpectation,
  type ActionIoResponseExpectation,
} from "./expectation";
import { isRecord } from "../../utils/json";
import { ACTION_IO_TRANSPORT } from "./capability";
import type { z } from "zod4";

const results: Readonly<Record<string, z.ZodType>> = {
  "agent.action.run": actionExecutionResultSchema,
  "agent.action.getExecution": actionExecutionResultSchema,
  "agent.action.validateRun": actionValidateRunResultSchema,
  "agent.action.cancel": actionCancelResultSchema,
  "agent.action.sendInput": actionInputReceiptSchema,
  "agent.action.closeInput": actionInputReceiptSchema,
  "agent.action.getInputStatus": actionInputReceiptSchema,
  "agent.action.readIo": actionIoPageSchema,
  "agent.action.listAvailable": actionListResultSchema,
  "agent.action.findExecution": actionFindResultSchema,
};
/** Validate the selected method only; never accept another method's result union. */
export const isValidActionIoResult = (method: string, result: unknown): boolean => {
  if (!Object.prototype.hasOwnProperty.call(results, method)) return false;
  const schema = results[method];
  if (!schema || !schema.safeParse(result).success) return false;
  try {
    return (
      Buffer.byteLength(JSON.stringify(result), "utf8") <=
      ACTION_IO_TRANSPORT.max_json_bytes
    );
  } catch {
    return false;
  }
};

/** General JSON-RPC envelope validation runs before this method-specific check. */
export const isValidActionIoResponse = (
  method: string | undefined,
  response: unknown,
  expected?: ActionIoResponseExpectation,
): boolean => {
  if (!method || !Object.prototype.hasOwnProperty.call(results, method)) return false;
  if (!isRecord(response)) return false;
  const executionMethod = [
    "agent.action.run",
    "agent.action.getExecution",
    "agent.action.validateRun",
    "agent.action.cancel",
  ].includes(method);
  const result = isRecord(response.result) ? response.result : undefined;
  const execution =
    method === "agent.action.cancel" && isRecord(result?.execution)
      ? result.execution
      : result;
  if (
    !Object.prototype.hasOwnProperty.call(response, "error") &&
    method !== "agent.action.validateRun" &&
    executionMethod &&
    (!execution || !isRecord(execution.io))
  )
    return false;
  if (
    method === "agent.action.cancel" &&
    result &&
    execution &&
    (result.execution_id !== execution.execution_id || result.status !== execution.status)
  )
    return false;
  // The negotiated budget includes correlation metadata and error envelopes.
  try {
    if (
      Buffer.byteLength(JSON.stringify(response), "utf8") >
      ACTION_IO_TRANSPORT.max_json_bytes
    )
      return false;
  } catch {
    return false;
  }
  if (Object.prototype.hasOwnProperty.call(response, "error"))
    return !Object.prototype.hasOwnProperty.call(response, "result");
  // For a wire JSON object the envelope already includes every result byte.
  // Custom objects can omit or replace the result during serialization.
  const field = Object.getOwnPropertyDescriptor(response, "result");
  const included =
    result &&
    field?.enumerable &&
    field.value === result &&
    !Array.isArray(response) &&
    !("toJSON" in response) &&
    !("toJSON" in result);
  return (
    (included
      ? results[method].safeParse(result).success
      : isValidActionIoResult(method, response.result)) &&
    (!expected || matchesActionIoExpectation(response.result, expected))
  );
};
