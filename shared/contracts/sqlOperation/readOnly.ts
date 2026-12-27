import type { BridgeCommand, RpcSingleCommand, SqlExecuteParams } from "../api";
import { PlugValidationError } from "../errors";
import { isSingleSelect } from "../../utils/sqlText";
import { sourceDiscoveryParamsSchema } from "./source";

export const requestsReadOnly = (command: RpcSingleCommand): boolean =>
  command.method === "sql.execute" && command.params.options?.read_only !== undefined;

export const readOnlyParamsIssue = (params: SqlExecuteParams): string | undefined => {
  if (
    typeof params.client_token !== "string" ||
    !params.client_token.trim() ||
    params.client_token.length > 8192 ||
    params.clientToken !== undefined ||
    params.auth !== undefined
  )
    return "read_only requires client_token without aliases.";
  if (
    !sourceDiscoveryParamsSchema.shape.database.safeParse(params.database).success ||
    !params.database?.trim()
  )
    return "read_only requires an explicit database.";
  if (params.idempotency_key !== undefined)
    return "read_only cannot be used with idempotency_key.";
  if (
    params.options?.read_only !== true ||
    params.options.multi_result ||
    params.options.prefer_db_streaming
  )
    return "read_only must be true without multi_result or prefer_db_streaming enabled.";
  if (!isSingleSelect(params.sql)) return "read_only requires a single SELECT statement.";
  return undefined;
};

/** Validate the final wire request even when the caller bypasses the n8n builder. */
export const checkReadOnlyDispatch = (command: BridgeCommand): boolean => {
  if (Array.isArray(command)) {
    if (command.some(requestsReadOnly))
      throw new PlugValidationError("read_only cannot be used in a JSON-RPC batch.");
    return false;
  }
  if (command.method !== "sql.execute" || !requestsReadOnly(command)) return false;
  const { id, params } = command;
  if (!(typeof id === "string" && id.trim()) && !Number.isFinite(id))
    throw new PlugValidationError("read_only requires an explicit JSON-RPC id.");
  const issue = readOnlyParamsIssue(params);
  if (issue) throw new PlugValidationError(issue);
  return true;
};
