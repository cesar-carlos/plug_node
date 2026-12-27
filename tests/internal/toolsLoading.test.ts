import { expect, it, vi } from "vitest";
import { createMockExecuteContext } from "../helpers/mockExecuteFunctions";

const loaded = vi.hoisted(() => vi.fn());
vi.mock(
  "../../packages/n8n-nodes-plug-database/generated/shared/n8n/plugToolsExecution",
  async (importOriginal) => {
    loaded();
    return importOriginal();
  },
);

it("should defer Tools until selected by a workflow", async () => {
  const { executePlugClientNode } =
    await import("../../packages/n8n-nodes-plug-database/generated/shared/n8n/plugClientExecution");
  await import("../../packages/n8n-nodes-plug-database/generated/shared/n8n/mcpCapabilityExecution");
  expect(loaded).not.toHaveBeenCalled();
  const context = createMockExecuteContext({
    credentials: {
      user: "fixture",
      password: "fixture",
      baseUrl: "https://fixture.invalid",
    },
    parameters: { resource: "tools", operation: "normalizeText", text: "  ação " },
    responses: [],
  });
  const [items] = await executePlugClientNode(context, {
    credentialName: "fixture",
    supportsSocket: false,
  });
  expect(items[0].json.result).toBe("acao");
  expect(loaded).toHaveBeenCalledTimes(1);
});
