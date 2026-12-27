import type { IExecuteFunctions, INodeExecutionData } from "n8n-workflow";

import { PlugValidationError } from "../contracts/errors";
import { executePlugClientAccessNode } from "./plugClientAccessExecution";
import { executePlugUserAccessNode } from "./plugUserAccessExecution";
import type { PlugClientNodeExecutionConfig } from "./plugClientExecutionTypes";
import { executePlugSqlNode } from "./plugSqlNodeExecution";
import { executeActionIoNode } from "./actionIoExecution";
import { executeSqlExtensionNode } from "./sqlExtensionExecution";

export type {
  PlugClientNodeExecutionConfig,
  PlugSocketExecutor,
} from "./plugClientExecutionTypes";

type PlugUnifiedResource =
  "sql" | "clientAccess" | "userAccess" | "tools" | "actionIo" | "sqlExtension";

const resolveUnifiedResource = (
  context: IExecuteFunctions,
  itemIndex: number,
): PlugUnifiedResource =>
  context.getNodeParameter("resource", itemIndex, "sql") as PlugUnifiedResource;

export const executePlugClientNode = async (
  context: IExecuteFunctions,
  config: PlugClientNodeExecutionConfig,
): Promise<INodeExecutionData[][]> => {
  const resource = resolveUnifiedResource(context, 0);
  const sourceItems = context.getInputData();
  const itemCount = sourceItems.length > 0 ? sourceItems.length : 1;

  for (let itemIndex = 1; itemIndex < itemCount; itemIndex += 1) {
    const nextResource = resolveUnifiedResource(context, itemIndex);
    if (nextResource !== resource) {
      throw new PlugValidationError(
        "Resource must stay the same for every item in one node execution.",
      );
    }
  }

  switch (resource) {
    case "sqlExtension":
      return executeSqlExtensionNode(context, config);
    case "actionIo":
      return executeActionIoNode(context, config);
    case "sql":
      return executePlugSqlNode(context, config);
    case "clientAccess":
      return executePlugClientAccessNode(context, {
        credentialName: config.credentialName,
        nodeDisplayName: config.nodeDisplayName,
      });
    case "userAccess":
      return executePlugUserAccessNode(context, {
        credentialName: config.credentialName,
        nodeDisplayName: config.nodeDisplayName,
      });
    case "tools": {
      const { executePlugToolsResource } = await import("./plugToolsExecution.js");
      return executePlugToolsResource(context, {
        credentialName: config.credentialName,
        nodeDisplayName: config.nodeDisplayName ?? "Plug Database",
        socketEventPublisher: config.toolSocketEventPublisher,
        socketEventListener: config.socketEventListener,
      });
    }
    default: {
      const exhaustiveCheck: never = resource;
      throw new PlugValidationError(`Unsupported Plug resource: ${exhaustiveCheck}`);
    }
  }
};
