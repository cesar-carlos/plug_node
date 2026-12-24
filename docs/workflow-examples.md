# Workflow Examples

[Remote actions](#account-only-credentials) · [SQL](#validate-access) · [Socket](#query-rows-over-socket) · [Tools](#generate-a-pdf-document) · [All importable examples](./socket/examples.md)

## Account-only credentials

Account-only workflows require **Agent Credential Source**, available since version 3.9.0. Import them and select your account credential on every Plug node; no credential IDs or tokens are embedded.

- [UTF-8 echo with one account credential](./socket/examples/action-account-echo-workflow.json): configure the saved echo Action ID in Referencia. Validate Run and Run send inputBase64 directly. The final check requires complete output, exit code 0 and exactly the 11 bytes of ação 🌱 after the script's PLUG_REMOTE_ECHO= prefix, joining chunks before decoding UTF-8. The example expects empty stderr and limits output verification to 8 MiB. A workflow timeout does not cancel the remote process; retain execution_id for reconciliation.
- [SQL Extensions with one account credential](./socket/examples/sql-extensions-account-workflow.json): reads agent health and source identity. Replace SUBSTITUA_BANCO before execution; it performs no SQL writes.

For a plain-text variant of the echo example, select **Input Format → Text UTF-8** in Validate Run and Run and set **Input Text** to `ação 🌱`. To choose the saved action interactively, select **Choose Action → Select From Authorized Catalog** in both nodes; keep the same action and idempotency key. The original Base64/ID example remains unchanged for compatibility.

Both explicitly select **Use Account Credential Only**, use REST initially and disable Retry On Fail. Change Channel consistently to Socket or relay when testing those transports. The account must contain a locally authorized Default Agent ID / Default Client Token pair. Hub login success does not validate those local grants.

The catalog acceptance workflow below intentionally retains separate credentials: its allowed, empty and denied roles exercise different authorization policies. Existing workflows without Agent Credential Source keep the separate mode.

## Authorized action catalog

Import [the catalog acceptance workflow](./socket/examples/catalog-acceptance-workflow.json) into n8n. Select your Hub account and map each agent credential by role. **Allowed** can list the two fixture actions. **Empty** can list actions but its allowlist contains no matching ID. **Denied** has a valid token without the list scope. The example uses REST and Page Size 1.

| Node           | Expected output in the fixture                                                                                                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| First page     | One action (`action`) and a nonempty `next_cursor`                                                                                                                                                                       |
| Second page    | `={{ $json.next_cursor }}` passes the cursor from the first node. The result contains `action-second` and `next_cursor: null`.                                                                                           |
| Empty catalog  | One n8n item containing `actions: []` and `next_cursor: null`                                                                                                                                                            |
| Denied catalog | With **On Error → Continue**, `json.error` contains `ACTION_IO_UNAUTHORIZED`, `scope_or_action_denied` and `retryable: false`. Branch on `error` before inspecting any input fields carried through by Continue On Fail. |

With **On Error → Stop Workflow**, the denied node stops execution. It reports “O agente negou acesso ao catálogo de ações” and identifies the local permissions to check. The acceptance harness also executes this variant on its own. See [real workflow validation](./communication-alignment.md#real-n8n-workflow).

## Draining Action I/O pages

Continue Read I/O using `next_sequence` and `next_offsets` until the `completed` event is consumed. Page-level `terminal` and `output_complete` describe process/capture state on the agent, not whether all output has been delivered. Require `completed.output_complete === true` and no `failure`; an incomplete completion is an error, not a reason to poll forever. An empty terminal page without a previously consumed completion must fail closed. Preserve byte order and decode UTF-8 only after joining the bytes.

### Report-generator workflow contract

The [workflow builder](../scripts/build-report-workflow-fixes.mjs) embeds the
[report helpers](../scripts/report-workflow-runtime.mjs) in n8n Code nodes. Call
`buildReportWorkflowFixes(original)` on the original four-route report workflow.
It returns a patched copy in `document` and an ordered list of `operations`. Use
one of these outputs once. The builder rejects duplicate nodes and unexpected
connections on the paths it replaces. Review the copy before applying it and
keep workflow exports with credential references out of Git.

Check `STATUS` even when the n8n execution is green. Handled business failures
return `STATUS: ERROR` with the existing `REQUEST_ID`, `MESSAGE` and `FILES` keys.

The page loop follows up to 100 catalog pages and preserves each agent's item
links. A page advances the checkpoint only after its sequence and both byte
offsets validate. Normalization checks the current execution's page history
against the last checkpoint and requires a complete `completed` event. The
response ID must match `REQUEST.id` exactly. Any agent failure keeps the aggregate
status at `ERROR`, even when later agents succeed. Successful partial files remain
in `FILES` for callers that explicitly support partial results.

`TIMEOUT` is a total workflow budget in milliseconds. It prevents new action starts
after the deadline and ends polling with a single cancellation request. An in-flight
transport request and cancellation acknowledgment can extend wall-clock time beyond
that budget. Check the execution state to confirm termination. No Run
or Cancel operation is automatically replayed. Failed cancellation retains the
execution identity and last consumed checkpoint in the per-agent error output.
If Run has no confirmed execution ID, use the original `error.idempotency_key`
from that output to reconcile the request before attempting another run.

The 64 MiB output limit is checked on every page, before decoding and accumulating
the next page in normalization. A received transport page can exceed the remaining
budget by at most the configured page size (up to 256 KiB); polling then stops.
This compatibility workflow still retains bounded pages in n8n execution history
and assembles the report response in memory. For large-file pipelines, prefer the
binary-storage example below and a streaming consumer instead of a JSON/base64 envelope.

Diagnostics prefer the generator's response message, then bounded stderr, even on
nonzero process exit. Raw stdout/base64 and debug payloads are not added to error
results. Keep the two layers of base64 encoding while this runner expects a
base64 string on stdin. Remove the inner encoding only when the runner accepts
plain JSON on stdin.

Run the [regression suite](../tests/public/reportWorkflow.test.ts) with
`npm run test:root -- tests/public/reportWorkflow.test.ts`.
Synthetic n8n validation on 2026-11-23 covered four agent branches, second-page
catalog selection, UTF-8 output, partial failure and deadline cancellation. These
tests use simulated transports and do not prove real PDF generation or remote
cancellation on a production agent.

### Complete output with bounded binary storage

Import [the complete-output example](./socket/examples/action-complete-output-workflow.json) with version 3.9.0 or later installed. It preserves preflight and uses only the account credential. Read Complete Output replaces the page loop and returns ordered binary references plus a checkpoint. Configure external binary storage first; inspect stop_reason, output_drained and output_complete before consuming the result. Persist partial binary data and its checkpoint together before resuming the same execution. This example does not automatically restart the process or persist checkpoints for you.

## Validate access

Use `Validate Context` as a quick end-to-end check for:

- login
- agent access
- client token acceptance

## Query rows over REST

Use `Plug Database` with:

- operation: `Execute SQL`
- SQL:

```sql
SELECT TOP 10 *
FROM Cliente
WHERE CodCliente = :codCliente;
```

- Named Params JSON:

```json
{
  "codCliente": "{{$json.CodCliente}}"
}
```

- response mode: `Aggregated JSON`

Expected result: one n8n item per returned row.

## Zero rows (Aggregated JSON)

Use `Execute SQL` with **Aggregated JSON** when the query may return no rows (for example a filter that matches nothing):

```sql
SELECT *
FROM Vendedor
WHERE ISNULL(Customizado_BotWhatsapp_Permitido, 'N') = 'S'
  AND TRIM(ISNULL(Customizado_BotWhatsapp_Numero, '')) <> '';
```

Expected result: **one** output item:

```json
{
  "rowCount": 0,
  "rows": [],
  "__plug": { "emptyResult": true }
}
```

Branch downstream with `IF` on `$json.__plug?.emptyResult` or `$json.rowCount === 0` instead of relying on zero items (which stops the workflow by default).

For large result sets, prefer `Channel = Socket`, enable **Prefer DB Streaming** when available, and use **Chunk Items** response mode. See [Socket SQL](./socket/sql-socket.md).

## Execute Batch (read-only smoke)

Use **Execute Batch** when the hub should run **multiple commands** in one `sql.executeBatch` RPC (not the same as **Multi Result** on a single SQL string).

- operation: `Execute Batch`
- Batch Commands JSON:

```json
[{ "sql": "SELECT TOP 5 * FROM Cliente" }, { "sql": "SELECT TOP 5 * FROM Vendedor" }]
```

- response mode: `Raw JSON-RPC` for debugging, or `Aggregated JSON` when the agent returns a single summarized payload

Use read-only `SELECT` statements in examples and staging. For mutating batches, enable transaction options only when the agent profile supports them.

## Execute Batch with coalesced input items

When several upstream items each carry a small batch payload, enable **Coalesce Input Items** under batch **Additional Options** so the node issues one `sql.executeBatch` call.

- Item 0 `Batch Commands JSON`:

```json
[{ "sql": "SELECT TOP 1 * FROM Cliente" }]
```

- Item 1 `Batch Commands JSON`:

```json
[{ "sql": "SELECT TOP 1 * FROM Vendedor" }]
```

Use the same agent, client credentials, operation, mode, channel and **Additional Options** on every item. **Continue On Fail** disables coalescing so each item can report its own error. The node returns one output item with `__plug.coalescedItemCount` when metadata is enabled.

## Query rows with page-based pagination

Use `Plug Database` with:

- operation: `Execute SQL`
- SQL:

```sql
SELECT *
FROM Cliente
WHERE cidade = :cidade
ORDER BY CodCliente;
```

- Named Params JSON:

```json
{
  "cidade": "{{$json.cidade}}"
}
```

- Additional Options:
  - Page: `1`
  - Page Size: `100`

Expected result: the first page of rows matching the current n8n item.

## Insert a row with parameters

The following write examples change data. Use a staging database and test records. Confirm the affected rows before repeating a request with an uncertain outcome.

Use `Plug Database` with:

- operation: `Execute SQL`
- SQL:

```sql
INSERT INTO Cliente (nome, email)
VALUES (:nome, :email);
```

- Named Params JSON:

```json
{
  "nome": "{{$json.nome}}",
  "email": "{{$json.email}}"
}
```

Expected result: the agent response for the insert command.

## Update a row safely

Use `Plug Database` with:

- operation: `Execute SQL`
- SQL:

```sql
UPDATE Cliente
SET email = :email
WHERE CodCliente = :codCliente;
```

- Named Params JSON:

```json
{
  "codCliente": "{{$json.CodCliente}}",
  "email": "{{$json.email}}"
}
```

`Require WHERE for UPDATE/DELETE` is enabled by default and blocks updates without a `WHERE` clause.

## Bulk insert rows

Use `Bulk Insert SQL` for high-volume inserts via `sql.bulkInsert` (mutating — use a staging table).

- Table: `dbo.MyStagingTable`
- Columns JSON:

```json
[
  { "name": "id", "type": "i64" },
  { "name": "name", "type": "text" }
]
```

- Rows JSON:

```json
[
  [1, "Alpha"],
  [2, "Beta"]
]
```

Prefer idempotency keys in Additional Options when retrying workflows.

## Delete a row safely

Use `Plug Database` with:

- operation: `Execute SQL`
- SQL:

```sql
DELETE FROM Cliente
WHERE CodCliente = :codCliente;
```

- Named Params JSON:

```json
{
  "codCliente": "{{$json.CodCliente}}"
}
```

Leave `Require WHERE for UPDATE/DELETE` enabled unless the workflow intentionally performs a global mutation.

## Execute a basic batch

Use `Plug Database` with:

- operation: `Execute Batch`
- Batch Commands JSON:

```json
[
  {
    "sql": "UPDATE Cliente SET email = :email WHERE CodCliente = :codCliente",
    "params": {
      "codCliente": "{{$json.CodCliente}}",
      "email": "{{$json.email}}"
    }
  },
  {
    "sql": "SELECT TOP 10 * FROM Cliente WHERE CodCliente = :codCliente",
    "params": {
      "codCliente": "{{$json.CodCliente}}"
    }
  }
]
```

Expected result: the normalized batch response. Each batch command is checked for unreplaced template markers, missing named parameters, and unsafe `UPDATE` or `DELETE` statements.

## Query rows over Socket

See [Socket examples](./socket/examples.md), the [glossary](./socket/glossary.md), and the importable workflows under [`docs/socket/examples/`](./socket/examples/) for SQL Socket, publish, wait, and trigger patterns.

Use `Plug Database` with:

- operation: `Execute SQL`
- channel: `Socket`
- response mode: `Aggregated JSON` or `Chunk Items`

Expected result: normalized JSON output with optional chunk emission for streaming responses.

## Generate a PDF document

Use `Plug Database` with:

- node: `Plug Database`
- resource: `Tools`
- operation: `HTML to PDF`
- HTML: an HTML string from a previous node or an expression
- CSS: optional inline stylesheet for the rendered document
- browser: `Browser Executable Path`, `PLUG_TOOLS_BROWSER_EXECUTABLE_PATH`, or an installed Chrome channel
- PDF options: set `PDF Media`, `Wait Until`, `Render Delay (ms)`, and output size limits for larger templates
- metadata: set `Metadata Property` if the input JSON already uses `__plugTools`

Expected result: the input JSON is preserved and the generated PDF is attached as n8n binary data.

## Generate a QR code or barcode

Use `Plug Database` with:

- node: `Plug Database`
- resource: `Tools`
- operation: `Generate Barcode`
- barcode type: `QR Code` for URLs or text, or a supported linear/2D barcode type
- output format: `PNG` for image workflows or `SVG` for vector output
- optional `Include Base64 JSON` when a downstream API needs a JSON string instead of binary data
- optional `Base64 Output Property` and `Metadata Property` to avoid overwriting existing JSON fields

Expected result: the input JSON is preserved and the generated image is attached as n8n binary data.

## Transform and validate payload data

Use `Plug Database` with:

- node: `Plug Database`
- resource: `Tools`
- operation: `Transform JSON` for JSONata projections, or `Validate JSON Schema` before sending payloads downstream
- output JSON property: defaults to `result`

Use these before SQL or access workflows when a workflow receives loose webhook data and needs a normalized, validated payload.

## Prepare files without standalone nodes

Use `Plug Database` with:

- node: `Plug Database`
- resource: `Tools`
- operations: document and image helpers such as `Merge PDFs`, `Extract PDF Text`, `Resize Image`, and `Create Thumbnail`
- binary input: `Binary Property`, default `data`
- binary output: `Output Binary Property`, default `data`

Use these helpers when the workflow needs file preparation close to Plug SQL, access, or socket-event logic.

## Encrypt and decrypt a value across executions

Use `Plug Database > Tools > Encrypt Text` to encrypt sensitive data, persist the full envelope, and decrypt it later in another execution or workflow.

Encrypt step:

- node: `Plug Database`
- resource: `Tools`
- operation: `Encrypt Text`
- text: the plaintext to protect
- passphrase: a strong passphrase from a secret store

Output (3.0.0):

```json
{
  "ciphertext": "...",
  "iv": "...",
  "salt": "...",
  "tag": "...",
  "algorithm": "aes-256-gcm",
  "iterations": 600000
}
```

Persist the **entire** envelope (including `iterations`) in your storage. Pass it back to `Decrypt Text` later:

- operation: `Decrypt Text`
- encryptedJson: the full envelope captured above
- passphrase: same passphrase used to encrypt

The `iterations` field is read from the envelope, so payloads written by 2.x (without `iterations`) still decrypt under the legacy 120000 default. New payloads use 600000 PBKDF2 iterations (OWASP 2023 alignment).

## Validate input with a JSON Schema

Use `Plug Database > Tools > Validate JSON Schema` to ensure inputs match a contract before sending them downstream.

- node: `Plug Database`
- resource: `Tools`
- operation: `Validate JSON Schema`
- data: the JSON to validate (often `{{$json}}`)
- schema: a JSON object or a boolean (`true` accepts anything; `false` rejects everything)

Example schema:

```json
{
  "type": "object",
  "required": ["id", "email"],
  "properties": {
    "id": { "type": "string" },
    "email": { "type": "string", "format": "email" }
  }
}
```

Output:

```json
{
  "valid": true,
  "errors": []
}
```

When `valid` is `false`, `errors` contains the Ajv error list. Boolean schemas (`true` / `false`) are accepted since 3.0.0.

## Parse a permissive CSV

Use `Plug Database > Tools > CSV to JSON` for CSV inputs that may have rows of varying width.

- node: `Plug Database`
- resource: `Tools`
- operation: `CSV to JSON`
- csv: the CSV text (often from a previous binary node)
- options: `header = true`, `skipEmptyLines = true`

Since 3.0.0 the tool tolerates `FieldMismatch` warnings (rows with more or fewer fields than the header). Only fatal Papa Parse errors abort the parse, so real-world CSVs with stray rows still come through.
