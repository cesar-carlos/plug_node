# Plug Database for n8n

[![CI](https://github.com/cesar-carlos/plug_node/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/cesar-carlos/plug_node/actions/workflows/ci.yml)
[![Release](https://github.com/cesar-carlos/plug_node/actions/workflows/publish.yml/badge.svg?branch=main)](https://github.com/cesar-carlos/plug_node/actions/workflows/publish.yml)

![Plug Database logo](https://raw.githubusercontent.com/cesar-carlos/plug_node/main/assets/app_icons/plug_connect-blockchain-512px.png)

Use `n8n-nodes-plug-database` to query a database through a Plug agent, run an approved remote action, handle events or expose selected tools to an AI workflow. The [package README](./packages/n8n-nodes-plug-database/README.md) covers installation and every operation.

**Em português** · [Índice da documentação](./docs/README.md) · [Guia de ações remotas e SQL durável](./docs/guia-acoes-remotas-n8n.md) · [Workflows para importar](./docs/socket/examples.md)

## Start a workflow

1. Install `n8n-nodes-plug-database` in your n8n instance and add **Plug Database** after a **Manual Trigger**.
2. Create a **Plug Database Account API** credential with **User (email)** and **Password**. The connection test checks Hub login. For SQL, set **Default Agent ID** and **Default Client Token** or supply overrides on the node.
3. Run **SQL → Validate Context** to check access to the agent. Then try a [read-only query](./docs/workflow-examples.md#query-rows-over-rest).

For **Agent Action I/O** and **SQL Extensions**, choose the [agent credential source](./docs/communication-alignment.md#workflow-use-and-safety) on each node. The default is a separate **Plug Agent API** credential. To use the account defaults, select **Use Account Credential Only**. Disable **Retry On Fail** and save the operation identifiers before dispatch.

## Choose a node

| Node                                       | Use it for                                                                  | Guide                                                                                           |
| ------------------------------------------ | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Plug Database                              | SQL, Agent Action I/O, SQL Extensions, Client Access, User Access and Tools | [Operations and credentials](./packages/n8n-nodes-plug-database/README.md#supported-operations) |
| Plug Database Socket Event Trigger         | Start a workflow on a custom event or an agent profile update               | [Socket events](./docs/socket/socket-event-trigger.md)                                          |
| Plug Database Plura.ai Automations Trigger | Receive a Plura.ai automation webhook                                       | [Credentials](./packages/n8n-nodes-plug-database/README.md#credentials)                         |
| Plug MCP Server                            | List, validate and execute approved business capabilities                   | [Capability definitions](./docs/mcp-hub/capability-nodes.md)                                    |
| Plug AI Hub                                | Generate agent prompts and tool configuration                               | [AI Hub rules](./docs/mcp-hub/ai-hub-rules.md)                                                  |

See [communication patterns](./docs/communication-patterns.md) for REST, Socket and relay selection. The [troubleshooting guide](./docs/socket/troubleshooting.md) covers lost responses and connection errors.

## Migrate an older workflow

The unified package includes the former Advanced nodes. See [Migration from Advanced](./packages/n8n-nodes-plug-database/README.md#migration-from-advanced) for the node mapping and credential aliases. Run the migrator from this repository's root against an exported workflow. Preview the changes before writing a copy.

```bash
npm run migrate:workflows -- ./workflow.json
npm run migrate:workflows -- --write --output-dir ./tmp/migrated ./workflow.json
```

Use `--check` in CI to exit with code 1 if migration is needed. For in-place updates, use `--write --backup` to keep a `.bak` copy. Verify the saved credential IDs and test the migrated workflow before removing the old package.

## Local development

For a targeted change, start with the [agent index](./AGENTS.md) and search the [implementation index](./docs/implementation-index.md) for the operation or symptom. Each entry points to the relevant source, check and guide.

Use Node.js `24.18.0` (see [.node-version](./.node-version)) and npm `12.2.1`. Check `node -v` before installing dependencies. The [toolchain check](./scripts/verify-toolchain.mjs) requires this exact version. Run the following from the repository root.

```bash
npm ci
npm run verify
```

| Task                                                                                   | Command                                                                   |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Check documentation links and example migrations                                       | `npm run verify:doc-links` and `npm run migrate:workflows:check-examples` |
| Run unit, integration and package tests                                                | `npm test`                                                                |
| Check the built package against the [tested host profiles](./docs/testing-strategy.md) | `npm run pack:check` after a successful build                             |
| Run [live integration tests](./tests/e2e/README.md) with a configured environment      | `npm run test:e2e`                                                        |
| Record a package change                                                                | `npm run changeset`                                                       |

See [contributing](./CONTRIBUTING.md) for review and release requirements.

## Releases and support

The [package changelog](./packages/n8n-nodes-plug-database/CHANGELOG.md) records published changes. The [release workflow](./docs/release-process.md) runs the public package scan after verifying a new npm version. `npm run scan:public` checks the published package. A passing scan alone does not establish n8n Cloud compatibility.

[Security policy](./SECURITY.md) · [MIT license](./LICENSE)
