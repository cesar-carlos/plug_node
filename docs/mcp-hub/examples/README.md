# Plug MCP Hub — Examples

The reference workflow is a template. It needs a local account credential, the pilot catalog and an operation selector before use.

## Files

| File                                                                   | Purpose                                                                       |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [`pilot-capabilities.json`](./pilot-capabilities.json)                 | Full pilot capability pack (8 capabilities) for `Capability Definitions JSON` |
| [`mcp-hub-reference.workflow.json`](./mcp-hub-reference.workflow.json) | Importable n8n workflow showing AI Hub → wiring → Switch → MCP Server         |

## How to use the pilot pack

1. Import the reference workflow and replace `REPLACE_ME` by selecting your **Plug Database Account API** credential on each of the three MCP Server nodes.
2. Keep **Authoring Mode → JSON**. In **Capability Definitions JSON**, switch to **Fixed** and replace the placeholder expression with the contents of `pilot-capabilities.json` on each node.
3. In **Wire Hub Config**, insert `mcpOperation: 'validate',` immediately after `...hub,` in the returned `json` object. Run the workflow. The fallback output of **Switch Operation** leads to **Validate Definitions**.
4. Change `mcpOperation` to `'list'` and run again. Check the published tool names before connecting an agent.
5. The `'call'` route also needs `capabilityName` and `capabilityParamsJson` on that item. Use only an approved capability and its declared business parameters. Keep definitions, credentials, transport settings and budgets under workflow control.

## How to wire AI Hub → MCP Server

**Automatic (preferred):** Plug AI Hub emits a `wiring` block with `systemPrompt`, `maxToolCallsPerTurn`, and `forbiddenCapabilityNamesJson`. When MCP Server **Forbidden Capability Names JSON** stays at `[]` and **Max Tool Calls Per Turn** stays at `0`, those values are inherited from the input item `wiring` (or Hub-shaped top-level fields). For Agent tool branches that do not carry Hub output, set **AI Hub Node Name** to the Hub node name.

**Workflow-owned (still required):**

- `toolCallCount` — track the current call number within each user turn, starting at 1
- `auditSessionId` — stable chat/session id across turns
- `includeAuditInOutput` — usually `false` on the agent-facing branch
- `systemPrompt` — bind Hub output into the AI Agent system message (MCP Server does not consume it)

The reference workflow keeps a small Code node that spreads Hub `wiring` and adds session fields:

```json
{
  "wiring": {
    "systemPrompt": "...",
    "maxToolCallsPerTurn": 5,
    "forbiddenCapabilityNamesJson": "[]",
    "auditSessionId": "<stable conversation id>",
    "toolCallCount": 1,
    "includeAuditInOutput": false
  }
}
```

The example starts at call 1. The server counts calls across items in a single execution. For a turn spanning multiple executions, keep the counter in trusted workflow storage and supply the current call number on each invocation. Keep it outside model-generated input. Map the following fields into Plug MCP Server.

- `Audit Session ID` ← `wiring.auditSessionId`
- `toolCallCount` ← `wiring.toolCallCount` (when `maxToolCallsPerTurn` is set and this is `0`/empty, the node treats the call as `#1`)
- `Include Audit In Output` ← `wiring.includeAuditInOutput`

`Operation = Validate Definitions` fails when the registry includes forbidden admin capabilities (`clientAccess` / `userAccess` naming).

## Recommended production checklist

- [ ] Paste / import `pilot-capabilities.json` and run **Validate Definitions**
- [ ] Run **List Capabilities** and confirm forbidden/admin names are absent
- [ ] Place **Plug AI Hub** upstream (or set **AI Hub Node Name**) so budget + forbidden names inherit without manual JSON
- [ ] Bind Hub `systemPrompt` into the AI Agent system message
- [ ] Keep `includeAuditInOutput=false` on the agent-facing branch
- [ ] Persist audit separately if you need compliance logs
- [ ] Increment `toolCallCount` for each call across executions in the same turn. Reset it for a new turn.
- [ ] Smoke **tools/call** with a filter + `maxRows` / masking capability from the pilot pack
- [ ] Smoke a SELECT-only SQL capability; confirm non-SELECT definitions fail validate/call governance
- [ ] Prefer Visual Builder for new capabilities; keep JSON for import/export

Client production sign-off remains outside this repository; use the checklist above as the gate before enabling the agent path.
