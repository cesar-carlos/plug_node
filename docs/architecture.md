# Architecture

The workspace builds one n8n package, [n8n-nodes-plug-database](../packages/n8n-nodes-plug-database/README.md). The [project summary](./project-summary.md) lists the five entry points. The [implementation index](./implementation-index.md) maps individual changes to source files, tests and contracts.

## Execution flow

1. The [package nodes](../packages/n8n-nodes-plug-database/nodes/) provide n8n lifecycle hooks and transport adapters. [Credential definitions](../packages/n8n-nodes-plug-database/credentials/) expose the settings available in the editor.
2. [Plug Database](../shared/n8n/plugClientExecution.ts) dispatches the selected resource. SQL and access operations use session runners. Agent Action I/O and SQL Extensions use dedicated transports. The workflow keeps the identifiers and checkpoints needed for [recovery](./communication-alignment.md#workflow-use-and-safety).
3. [REST](../shared/rest/) and [Socket](../shared/socket/) handle the [transport contracts](./communication-patterns.md). [Output helpers](../shared/output/) turn results and errors into n8n items. Local tools can process documents and data without a remote SQL command.
4. The [MCP Server](./mcp-hub/architecture.md) validates capabilities and applies governance before execution. AI Hub produces configuration. The workflow supplies the call counter when one turn spans multiple executions.

## Source and generated files

Edit [shared](../shared/) directly. `npm run sync-shared` copies the source to `packages/n8n-nodes-plug-database/generated/shared` before lint, tests and builds. Package code imports that copy. Shared code cannot import package nodes or credentials. Run `npm run verify:deps` to check the boundary.

## Shared Core

- `auth`: login, refresh, session reuse
- `contracts`: REST, JSON-RPC, PayloadFrame, and error contracts
- `rest`: bridge execution and REST Socket Event publish
- `socket`: relay, consumer command, custom event sessions, and frame codec
- `output`: n8n item shaping
- `n8n`: node description builders, MCP authoring/parameter parsing, and execution helpers
- `mcp`: framework-independent capability registry, governance, envelopes, and audit sanitization
- `tools`: reusable document, image, data, and security operations
- `logging`: safe diagnostic metadata
- `utils`: shared JSON, SQL text, URL, string and concurrency helpers

## Verification

The [scripts](../scripts/) directory contains synchronization, validation, packaging and migration tools. The [testing strategy](./testing-strategy.md) covers shared and package suites. [Live integration tests](../tests/e2e/README.md) run separately from `npm run verify`.
