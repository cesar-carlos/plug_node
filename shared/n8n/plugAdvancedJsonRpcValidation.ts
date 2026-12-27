import type { z } from "zod4";

import type { PlugCommandMethod, RpcSingleCommand } from "../contracts/api";
import { HUB_METADATA_PARAMS_MAX_BYTES } from "../contracts/api";
import { PlugValidationError } from "../contracts/errors";
import { checkReadOnlyDispatch } from "../contracts/sqlOperation/readOnly";
import {
  advancedJsonRpcCommandSchema,
  legacySqlHubLimits,
} from "./plugAdvancedJsonRpcMethodSchemas";
import { assertBulkInsertWithinHubLimits } from "./plugSqlPerformanceHints";
import { legacyJsonRpcSchemaError } from "./legacyJsonRpcSchemaErrors";

const formatZodIssuePath = (path: ReadonlyArray<PropertyKey>): string =>
  path.length === 0 ? "command" : path.map(String).join(".");

const formatZodIssues = (issues: z.ZodIssue[]): string =>
  issues
    .slice(0, 4)
    .map((issue) => {
      const location = formatZodIssuePath(issue.path);
      return location === "command" ? issue.message : `${location}: ${issue.message}`;
    })
    .join("; ");

// The builder checks serialized limits after applying credential overrides.
export const parseAdvancedJsonRpcEnvelope = (
  value: unknown,
  label = "Raw JSON-RPC Command",
): RpcSingleCommand => {
  const parsed = advancedJsonRpcCommandSchema.safeParse(value, {
    error: legacyJsonRpcSchemaError,
  });
  if (!parsed.success) {
    throw new PlugValidationError(
      `${label} is invalid. ${formatZodIssues(parsed.error.issues)}`,
    );
  }

  return parsed.data as RpcSingleCommand;
};

export const assertBridgeParamLimits = (
  command: RpcSingleCommand,
  maxBulkRows: number = legacySqlHubLimits.bulkRowsCeiling,
): void => {
  checkReadOnlyDispatch(command);
  if (command.method === "sql.bulkInsert") {
    const { table, columns, rows } = command.params;
    assertBulkInsertWithinHubLimits(table, columns, rows, command.params, maxBulkRows);
  } else if (
    (command.method === "agent.getProfile" ||
      command.method === "client_token.getPolicy" ||
      command.method === "rpc.discover") &&
    command.params &&
    Buffer.byteLength(JSON.stringify(command.params)) > HUB_METADATA_PARAMS_MAX_BYTES
  ) {
    throw new PlugValidationError(
      `RPC params exceed ${HUB_METADATA_PARAMS_MAX_BYTES} UTF-8 bytes`,
    );
  }
};

export const parseAdvancedJsonRpcCommand = (
  value: unknown,
  label?: string,
): RpcSingleCommand => {
  const command = parseAdvancedJsonRpcEnvelope(value, label);
  assertBridgeParamLimits(command);
  return command;
};

export const assertAdvancedJsonRpcMethod = (
  command: RpcSingleCommand,
  expectedMethod: PlugCommandMethod,
  label = "Raw JSON-RPC Command",
): void => {
  if (command.method !== expectedMethod) {
    throw new PlugValidationError(
      `${label} method must be ${expectedMethod} for the selected operation`,
    );
  }
};
