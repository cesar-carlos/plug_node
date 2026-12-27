# n8n-nodes-plug-database

![Plug Database logo](https://raw.githubusercontent.com/cesar-carlos/plug_node/main/assets/app_icons/plug_connect-blockchain-512px.png)

Connect n8n to Plug agents for SQL, approved remote actions, access management and events. The package also includes local tools, a Plura.ai webhook trigger and two nodes for AI workflows.

## Installation

Install `n8n-nodes-plug-database` through the community node installer of your self-hosted n8n instance. For a manual installation matching this revision, run the following command in the instance's community nodes directory and restart n8n.

```bash
npm install n8n-nodes-plug-database@3.9.1
```

See the [package changelog](https://github.com/cesar-carlos/plug_node/blob/main/packages/n8n-nodes-plug-database/CHANGELOG.md) for version history and the [migration instructions](#migration-from-advanced) for older Advanced workflows.

## Included Nodes

| Node                                       | When to use it                                                                                                            |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Plug Database                              | Run an operation from one of the six resources below.                                                                     |
| Plug Database Socket Event Trigger         | Start a workflow on a custom event or `client:agent.profile.updated`.                                                     |
| Plug Database Plura.ai Automations Trigger | Receive an automation webhook from Plura.ai. Existing workflows keep the internal name `pluraAiAutomationsTrigger`.       |
| Plug MCP Server                            | List, validate and call approved SQL and tool capabilities inside n8n. This node does not start an HTTP or stdio service. |
| Plug AI Hub                                | Build prompts and configuration for an AI agent. The execution layer enforces access rules and call limits.               |

To wait for one event during an execution, choose **Plug Database → Tools → Socket → Wait for Socket Event**.

## Credentials

Create a **Plug Database Account API** credential with **User (email)** and **Password**. The Hub API address is fixed at `https://plug-server.se7esistemassinop.com.br/api/v1`. The credential test checks login. Use **SQL → Validate Context** to check agent access and **Agent Action I/O → Validate Run** to check a specific action.

| Use case                            | Where to configure it                                                                                                                                                                                                               |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SQL                                 | Set **Default Agent ID** and **Default Client Token** on the account. A value supplied on the node overrides its corresponding default.                                                                                             |
| Agent Action I/O and SQL Extensions | Keep **Agent Credential Source → Use Separate Agent Credential** (default) and select **Plug Agent API** with **Agent ID** and **Local Client Token**, or select **Use Account Credential Only** and fill in both account defaults. |
| Socket frame signing                | Set **Payload Signing Key** and **Payload Signing Key ID** on the account when needed. **Payload Signing Previous Keys JSON** supports key rotation.                                                                                |
| Plura.ai trigger                    | Select **Plura.ai Automations API** with **Email**, **Password** and an optional **API Key**.                                                                                                                                       |

For actions and SQL Extensions, the account always authenticates with the Hub. The node reads the agent ID and token together from the selected source. Missing fields or denied permissions stop the request without trying another credential. Keep the same source on each node of the workflow.

## Supported Operations

Choose **Resource**, then **Operation**. For **Tools**, select **Tool Category** first.

| Resource         | Operations                                                                                                                                                  |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SQL              | Validate Context, Execute SQL, Execute Batch, Bulk Insert SQL, Cancel SQL, Discover RPC, Get Agent Profile, Get Client Token Policy                         |
| Agent Action I/O | List Available Actions, Validate Run, Run, Find Execution, Get Execution, Send Input, Close Input, Get Input Status, Read I/O, Read Complete Output, Cancel |
| SQL Extensions   | Get Agent Health, Describe Source, Describe Schema, Describe Query, Execute Operation, Get Operation, Cancel Operation                                      |
| Client Access    | List Client Agents, Get Client Agent, List Access Requests, Request Agent Access, Revoke Agent Access, Get Client Token, Set Client Token                   |
| User Access      | List Agent Catalog, List Access Requests, Approve Access Request, Reject Access Request, List Agent Clients, Revoke Agent Client Access                     |
| Tools            | See the categories below.                                                                                                                                   |

### Tool categories

- **Documents** — `HTML to PDF`, `Markdown to PDF`, `Text to PDF`, `Merge PDFs`, `Split PDF`, `Extract PDF Text`
- **Image** — `Resize Image`, `Convert Image`, `Compress Image`, `Add Image Watermark`, `Create Thumbnail`
- **Code / Identification** — `Generate Barcode`, `Read Barcode`, `Validate CPF/CNPJ`, `Format CPF/CNPJ`, `Generate UUID`
- **Data** — `Transform JSON`, `CSV to JSON`, `JSON to CSV`, `Normalize Text`, `Extract Regex Fields`, `Validate JSON Schema`
- **Security** — `Generate Hash`, `HMAC Sign`, `Base64 Encode/Decode`, `JWT Decode`, `Encrypt Text`, `Decrypt Text`
- **Dates / Values** — `Format Date`, `Parse Date`, `Add Business Days`, `Format Currency`, `Number to Words`
- **Plug Specific** — `Build Socket Event Payload`, `Validate Client Token`, `Validate Agent Context`, `Build SQL Request`, `Parse SQL Rows`, `Generate Access Request Summary`
- **Socket** — `Publish Socket Event`, `Wait for Socket Event`

`JWT Decode` displays the header and claims of a compact JWT without verifying
its signature or expiration. Treat the output as untrusted data and keep it
out of authorization decisions.

## Query metadata and read-only SQL

**SQL Extensions → Describe Query** requests column metadata without executing a SELECT. Use Parameters such as `{"contractVersion":1,"database":"Example","sql":"SELECT id FROM dbo.orders"}`. The node supplies the token. The initial agent supports descriptions only on SQL Server and rejects nonempty business parameters.

The initial agent supports protected reads only on PostgreSQL. Both features require a single SELECT from one source with simple unquoted names. Avoid JOINs, CTEs, functions, quotes, comments and locks. Bind business values in PostgreSQL using named parameters.

For **SQL → Execute SQL**, set **Database** and enable **Read Only** to require agent-enforced read-only execution. Advanced mode requires an explicit ID and `params.options.read_only: true`. Omit the flag for ordinary SQL. Disable **Retry On Fail**, **Multi Result** and **Prefer DB Streaming** and omit idempotency keys. Each feature needs independent Hub and agent support. An unavailable feature stops the request without retry or downgrade.

When the agent provides column metadata, **Include Plug Metadata** exposes it in `__plug.column_metadata` on the first item of each aggregated result, including empty results.

## Remote actions and durable SQL

Choose **REST**, **Socket** or **Relay** explicitly for **Agent Action I/O** and **SQL Extensions**. Disable **Retry On Fail**. These operations never switch transports or replay a command automatically.

1. Select an authorized action by ID or from the catalog. Save an idempotency key and run **Validate Run** before **Run**. If the response is lost, use **Find Execution** with the original Action ID and key.
2. Save the returned `execution_id`. For incremental input, keep each message ID and sequence. Check **Get Input Status** if an acknowledgement is lost.
3. With **Read I/O**, consume pages through the `completed` event. Save `next_sequence` and `next_offsets` after consuming each page. Check `completed.output_complete`, any `failure` and the process exit status.
4. For larger outputs, **Read Complete Output** writes ordered chunks to external n8n binary storage. Persist the chunks and checkpoint together. Require `stop_reason = completed`, `output_drained = true` and `output_complete = true` before treating the capture as complete.

For a durable SQL write, persist `operationId`, `fingerprint`, `sourcePhysicalId` and `database` before **Execute Operation**. Use that same reference for **Get Operation** or **Cancel Operation**. After a timeout or cancellation request, check the final state before deciding whether another write is safe.

See the [team guide in Portuguese](https://github.com/cesar-carlos/plug_node/blob/main/docs/guia-acoes-remotas-n8n.md) and the [importable workflows](https://github.com/cesar-carlos/plug_node/blob/main/docs/socket/examples.md).

## SQL Examples and Safe Mode

`Resource = SQL` uses guided placeholders as references instead of inserting an executable query automatically. Replace template markers such as `{{substitua_pela_tabela}}` before running the node.

For named parameters, use SQL placeholders and `Named Params JSON`:

```sql
SELECT TOP 10 *
FROM Cliente
WHERE CodCliente = :codCliente;
```

```json
{
  "codCliente": "{{$json.CodCliente}}"
}
```

Guided SQL and guided batch commands reject unreplaced template markers, missing named parameters, and `UPDATE` or `DELETE` statements without a `WHERE` clause. Turn off `Require WHERE for UPDATE/DELETE` only for workflows that intentionally perform a global mutation. Advanced JSON-RPC mode does not apply these guided-mode checks.

### Choosing SQL operations

| n8n operation       | Hub method         | When to use                                                                       |
| ------------------- | ------------------ | --------------------------------------------------------------------------------- |
| **Execute SQL**     | `sql.execute`      | One statement (or several result sets with **Multi Result** on the same SQL text) |
| **Execute Batch**   | `sql.executeBatch` | Several independent commands in one RPC (`commands[]` array)                      |
| **Bulk Insert SQL** | `sql.bulkInsert`   | High-volume inserts with column schema + row matrix (mutating)                    |

Do not confuse **Multi Result** (`sql.execute` + `options.multi_result`) with **Execute Batch** (`sql.executeBatch`). They use different hub contracts.

**Bulk Insert SQL** sends `sql.bulkInsert` with JSON column definitions and row arrays (mutating). Use a dedicated staging table and idempotency keys in production.

**Prefer DB Streaming** (SQL options) sets `options.prefer_db_streaming` for eligible `SELECT` statements when using Socket.

**Empty results:** with **Aggregated JSON**, zero SQL rows produce one item with `rowCount: 0` and `__plug.emptyResult: true` so workflows can continue. See [Hub contract alignment](https://github.com/cesar-carlos/plug_node/blob/main/docs/hub-contract-alignment.md).

For output modes, buffers, retry handling and coalescing batch inputs, see [performance and reliability](https://github.com/cesar-carlos/plug_node/blob/main/docs/performance-and-reliability.md).

## Socket Compatibility

- For **SQL → Socket**, node `typeVersion: 2` prefers `agents:command` on `/consumers`. Version 1 uses relay for its supported operations.
- If a capability probe times out **before dispatch**, an eligible single command can use relay. A lost response after dispatch never triggers a second submission over relay.
- JSON-RPC batch arrays require correlated `agents:command` responses. Guided **Execute Batch** sends one `sql.executeBatch` command.
- Publish custom events over REST or Socket. Start the listener before publishing. The continuous trigger supports reconnect, queue limits, signature checks and event ID deduplication.

## Migration From Advanced

Migrate saved workflows that reference removed Advanced node types.

- `plugDatabaseAdvanced` -> `plugDatabase`
- `plugDatabaseAdvancedSocketEventTrigger` -> `plugDatabaseSocketEventTrigger`
- `plugDatabaseAdvancedPdf` and `plugDatabaseAdvancedBarcode` -> `Plug Database` with `Resource = Tools`

Saved credentials named `plugDatabaseApi`, `plugDatabaseAdvancedApi`, `plugDatabaseClientApi` and `plugDatabaseUserApi` remain available as aliases of `plugDatabaseAccountApi`. The [workspace migrator](https://github.com/cesar-carlos/plug_node/blob/main/README.md#migrate-an-older-workflow) updates exported node types and credential keys while preserving credential IDs. Run it from a checkout of the repository.

After importing and testing the migrated workflows, uninstall `n8n-nodes-plug-database-advanced` and restart n8n. If the old menu entries remain, refresh the community node cache.

## Tool Runtime Notes

PDF rendering uses **Browser Channel → Auto** by default. It tries Playwright Chromium, then checks common browser paths on Linux and macOS. On Windows, if the managed Chromium version is missing, set **Browser Executable Path** to the installed Chrome or Chromium executable, or set `PLUG_TOOLS_BROWSER_EXECUTABLE_PATH` in the n8n process environment. The node field takes precedence. This also works when browser downloads were skipped during installation.

Use n8n's built-in `Compression`, `Convert to File`, and `Extract From File` nodes for gzip, base64, and generic file conversion.

## Documentation

- [Documentation index](https://github.com/cesar-carlos/plug_node/blob/main/docs/README.md)
- [Plug MCP Server and Plug AI Hub](https://github.com/cesar-carlos/plug_node/blob/main/docs/mcp-hub/README.md)
- [Workspace overview](https://github.com/cesar-carlos/plug_node/blob/main/README.md)
- [Project summary](https://github.com/cesar-carlos/plug_node/blob/main/docs/project-summary.md)
- [Communication patterns](https://github.com/cesar-carlos/plug_node/blob/main/docs/communication-patterns.md)
- [Socket guide](https://github.com/cesar-carlos/plug_node/blob/main/docs/socket/README.md)
- [Custom Socket Events](https://github.com/cesar-carlos/plug_node/blob/main/docs/socket/custom-events.md)
- [Client Access](https://github.com/cesar-carlos/plug_node/blob/main/docs/client-access.md)
- [User Access](https://github.com/cesar-carlos/plug_node/blob/main/docs/user-access.md)
- [Workflow examples](https://github.com/cesar-carlos/plug_node/blob/main/docs/workflow-examples.md)
