import { DEFAULT_API_VERSION } from "../contracts/api";
import { PlugValidationError } from "../contracts/errors";
import { rpcMetaSchema } from "./plugAdvancedJsonRpcMethodSchemas";
import { assertBridgeParamLimits } from "./plugAdvancedJsonRpcValidation";
import type {
  JsonObject,
  PlugResolvedExecutionContext,
  RpcSingleCommand,
} from "../contracts/api";

export const applyCommandDefaults = (
  command: RpcSingleCommand,
  executionContext: PlugResolvedExecutionContext,
  apiVersion?: string,
  meta?: JsonObject,
  maxBulkRows?: number,
): RpcSingleCommand => {
  let effectiveMeta = command.meta;
  if (meta) {
    const parsed = rpcMetaSchema.safeParse(meta);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new PlugValidationError(`meta.${issue.path.join(".")}: ${issue.message}`);
    }
    effectiveMeta = parsed.data;
  }
  const nextCommand: RpcSingleCommand = {
    ...command,
    jsonrpc: "2.0",
    api_version: apiVersion ?? command.api_version ?? DEFAULT_API_VERSION,
    ...(effectiveMeta ? { meta: effectiveMeta } : {}),
  } as RpcSingleCommand;

  const token = executionContext.resolvedClientToken;
  const result =
    nextCommand.method === "rpc.discover" ||
    (nextCommand.method === "sql.cancel" && !token)
      ? nextCommand
      : withClientToken(nextCommand, token);
  assertBridgeParamLimits(result, maxBulkRows);
  return result;
};

function withClientToken<T extends RpcSingleCommand>(
  command: T,
  token: string | undefined,
): T {
  return { ...command, params: { ...command.params, client_token: token } };
}
