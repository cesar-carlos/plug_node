import { describe, expect, it } from "vitest";

import type { BuiltCommandRequest } from "../../packages/n8n-nodes-plug-database/generated/shared/contracts/api";
import { rotateBuiltRequestCommandIdsForRetry } from "../../packages/n8n-nodes-plug-database/generated/shared/n8n/plugCommandIdRotation";

const baseRequest = (): BuiltCommandRequest => ({
  operation: "executeSql",
  agentId: "agent-1",
  channel: "rest",
  responseMode: "aggregatedJson",
  command: {
    jsonrpc: "2.0",
    method: "sql.execute",
    id: "fixed-id",
    params: {
      idempotency_key: "workflow-key",
      sql: "SELECT 1",
    },
  },
});

describe("rotateBuiltRequestCommandIdsForRetry", () => {
  it("should keep notifications as notifications across retries", () => {
    const request = {
      ...baseRequest(),
      operation: "discoverRpc" as const,
      command: { method: "rpc.discover" as const, id: null },
    };
    expect(rotateBuiltRequestCommandIdsForRetry(request, 1).command).toMatchObject({
      id: null,
    });
  });
  it("keeps the first attempt unchanged", () => {
    const request = baseRequest();
    expect(rotateBuiltRequestCommandIdsForRetry(request, 0)).toBe(request);
  });

  it("rotates jsonrpc id on retry", () => {
    const first = rotateBuiltRequestCommandIdsForRetry(baseRequest(), 1);
    const second = rotateBuiltRequestCommandIdsForRetry(baseRequest(), 2);

    expect(Array.isArray(first.command)).toBe(false);
    if (!Array.isArray(first.command)) {
      expect(first.command.id).not.toBe("fixed-id");
      expect(second.command).not.toEqual(first.command);
      expect(
        (first.command.params as { readonly idempotency_key?: string }).idempotency_key,
      ).toBe("workflow-key");
    }
  });
});
