# Communication alignment

This guide covers Agent Action I/O, SQL Extensions and their acceptance evidence. Start with [communication patterns](./communication-patterns.md) to select a transport and the [Hub contract index](./hub-contract-alignment.md) to locate the upstream protocol.

## Implemented scope

- Agent Action I/O exposes eleven [operations](../packages/n8n-nodes-plug-database/README.md#supported-operations). **Read Complete Output** uses repeated bounded **Read I/O** calls and adds no new RPC method.
- Use dedicated single-dispatch REST/socket/relay transports, bounded pages and
  caller-owned stable action keys, message IDs, sequences, cursors and offsets.
- Support Base64, UTF-8 text and n8n binary input. Preserve output bytes and
  structured uncertainty. An input receipt alone cannot prove business success.
- Validate method-specific responses against the shared Hub fixture corpus.
- Add SQL Extensions: `sql.describeSource`, `sql.describeSchema`, `sql.describeQuery`,
  `sql.operation.execute/get/cancel`, and `agent.getHealth`. Plans retain typed
  scalars, row bounds, prior-output bindings, source and structure expectations.
  Every response is checked against the selected method and request identity.
- Preserve `sql.execute.expectedSource/expectedStructure` in advanced SQL,
  forward credentials in `sql.cancel`, and reject fractional batch concurrency.

The inventory covers 24 methods in the extended OpenRPC 2.11.2 catalog.
Older agents can omit `sql.describeQuery`. Action execution selects faithful I/O v1.
The legacy method union is deliberately unchanged: new lifecycle methods cannot
enter the legacy automatic retry pipeline. Existing default API-version behavior
remains compatible; new bridge calls let the Hub select its current version.

## Workflow use and safety

Select **Agent Action I/O** or **SQL Extensions** in Plug Database. The account credential always authenticates the Hub. **Agent Credential Source** selects where the agent ID and locally provisioned token come from:

- **Use Separate Agent Credential** (default, including existing workflows without this setting): use **Plug Agent API**. Account agent/token defaults are ignored.
- **Use Account Credential Only**: use **Default Agent ID** and **Default Client Token** from the account credential. Both are required; **Plug Agent API** is hidden and is not read, even if an old binding remains in the workflow.

The selection applies equally to REST, Socket and relay. It never mixes fields from different credentials or falls back after missing fields or authorization failures. Use the same source and target on all nodes of an action lifecycle. Changing credential storage does not grant scopes or change single dispatch, checkpoints or retries. Existing workflows need no migration; switching to account mode is explicit. Keep separate credentials for independently managed tokens or multiple agents sharing a Hub account.

The account connection test checks Hub login only, not agent token scopes or action permissions. Use **Validate Run** for a read-only action check. The separate agent credential lint exception is scoped to this one class and tested; remove it when two-credential testing is available in n8n.

### Catalog and input

**List Available Actions** returns one authorized page per input item, including an empty page. It requires negotiated I/O v1 and `agentActions.catalogVersion: 1`, plus the agent's list, run and I/O grants and action allowlist. Set Page Size to 1–50 (default 20). Leave Cursor empty on the first call, pass `next_cursor` unchanged to the next call with the same agent and client, and stop at `null`. A cursor invalidated by restart or a deleted boundary requires a fresh listing. Capability or authorization errors remain errors. Use Validate Run to check a selected action and trigger before launch.

Persist the action key, message ID and intended sequence before submitting.
`run` and `validateRun` share `io.version=1`, `mode=faithful`, initial-input and
close selection. Missing initial input differs from an explicit empty block.
`getExecution` suppresses legacy redacted text; retrieve original bytes with
`readIo`. Its result preserves all events and also exposes each output event as
`binary.event_<sequence>` with stream and byte offset in JSON. No newline,
encoding conversion or placeholder expansion is applied. Stored n8n binary
input is read with a bounded stream and rejected above 64 KiB before dispatch.

### Output and recovery

Supply committed `after_sequence`, stdout and stderr offsets to Read I/O.
The output includes `next_sequence` and `next_offsets`; commit these only after
consuming the entire page. Offset gaps/overlaps fail closed across pages.
`terminal` and process exit do not establish complete capture: preserve the
completed event, `output_complete`, receipt state and nullable byte progress.

Disable n8n **Retry On Fail** (enforced before login). No auth refresh, ACK,
reconnect, transport fallback or polling loop replays a command. Recovery is an
explicit Find Execution/Get Execution/Get Input Status call with original IDs.
Unknown outcomes require business reconciliation; a new key is a new intent.
SQL cancellation acceptance similarly does not establish rollback.

### Timeouts and transport limits

Each transport request has a 30-second response budget. A single `readIo` long poll waits at most 20 seconds. [Read Complete Output](./guia-acoes-remotas-n8n.md#leitura-completa-output_drained-e-checkpoint) also bounds the entire read by elapsed time, bytes, pages and chunks.
SQL's plan timeout (up to 300 seconds) is separate: a response timeout can leave
the durable operation running, so query the original identity. Legacy SQL keeps
its existing timeout. I/O enforces 512 KiB logical JSON/1 MiB wire envelope;
SQL accepts 2 MiB parameter plans (1 MiB per statement), with 3 MiB request and
4 MiB response envelope ceilings. Limits are checked before binary decoding.
The REST transport rejects redirects and caps streaming bytes before parsing;
it uses native fetch because the n8n helper does not expose that pre-buffer cap.
Custom n8n HTTP-helper proxy behavior is not inherited by this bounded adapter.

Socket connections are reused only within one node execution and credential
identity, then disposed. A long read does not lock the transport's write/control
path; separate pending-read limits reserve control capacity. n8n input items are
processed in order to preserve input sequences. Do not put a waiting read before
a dependent input in the same sequential workflow: run reader and controller as
separate workflow branches/executions. No connection or cursor is global.

### Capability negotiation

Static discovery never enables an extension. Every command is admitted or
refused by the Hub's current authenticated agent capability negotiation and the
agent's live authorization. Missing negotiation is surfaced, with no downgrade.
The node neither advertises capabilities on behalf of the agent nor activates
development feature flags. SQL Parameters use contract JSON because translating
typed plans into SQL would change their meaning; credentials cannot be supplied
inside that JSON.

### Query metadata and read-only execution

The authorized agent detail can report `sqlDescribeQuery` and `sqlReadOnly` independently
as `1` or `null`. Older Hubs omit them. Only the authenticated dispatch check can admit
each extension. Keep the flags off unless the selected agent and driver support the request.
An HTTP 409 `CAPABILITY_UNAVAILABLE` or native RPC refusal ends the call.

The initial agent supports **SQL Server only** for description and **PostgreSQL only**
for protected reads. Both accept one SELECT from a single table or schema-qualified
source with simple unquoted identifiers. Avoid JOINs, CTEs, function calls, quotes,
comments, locks, transaction control and additional statements. Use named bindings
for PostgreSQL business values. The driver and agent can reject a syntactically valid
request. The client never rewrites the SQL to obtain acceptance.

- `sql.describeQuery` uses SQL Extensions with a generated ID and contract version 1.
  It accepts one SELECT, an explicit database and optional source checks. The contract
  reserves `params` for named bindings. The initial agent rejects nonempty bindings.
  Structure checks require `expectedSource`. The credential supplies `client_token`.
  The only success fields are `contractVersion` and `column_metadata` with 1–1024 columns.
  Each column has a name and contiguous ordinal starting at 1. Optional ODBC type and
  type system occur together. Native type, nullability, size, precision and scale are
  optional. No row sampling or execution fallback is allowed.
- `sql.execute` sends `params.options.read_only: true` only on opt-in. It requires
  a non-null ID, database and canonical token. Guided SQL generates the ID. Advanced
  requests supply it explicitly. Token aliases, idempotency keys, batches,
  notifications, multiple results and database streaming are incompatible.
  The client skips reactive authentication replay, transient retry, redirects and
  automatic relay fallback. Chunk Items uses aggregated output for the materialized result.
  The local SELECT check is a preflight. The agent and driver enforce read-only access.
- With **Include Plug Metadata**, the first item of each aggregated result or Socket
  stream carries validated `__plug.column_metadata` if supplied. Empty aggregated
  results retain the evidence. Legacy name-only columns are accepted. Raw JSON-RPC
  keeps the original payload. [Workflow examples](./guia-acoes-remotas-n8n.md#descrever-uma-consulta-e-exigir-somente-leitura).

## Acceptance boundaries

`npm run verify` passed 909 root tests and 380 package tests. One pre-existing
optional test was skipped. Coverage reached 85.21% of lines and 75.71% of
branches with the existing thresholds. The archive is 250,866 bytes (69.7% of the
360,000-byte budget) and contains five nodes and seven credentials. Verification
and installation logs are `tmp/e2e-logs/n8n-workflow-verify.log` and
`tmp/e2e-logs/n8n-workflow-pack.log`.
The package installation check loaded the five nodes and seven credentials with n8n-workflow 2.16.0 and 2.45.4. The native profile exercised Sharp, Chromium and PDF extraction. Contract tests import the generated modules shipped in the package.

Importable API is now available after `npm run build` under
`packages/n8n-nodes-plug-database/dist/generated/shared/`:
`contracts/actionIo/client.js` exports `callActionIo(transport, operation, params,
credential)` and `nextActionIoOffsets`; `rest/actionIoTransport.js` exports
`createRestActionIoTransport`; `socket/actionIoTransport.js` exports
`createSocketActionIoTransport` for an authenticated connection. Transports return
logical JSON-RPC envelopes. `socket/actionIoConnection.js` owns optional connection
and relay setup. `contracts/sqlOperation/client.js` exports `callSqlExtension`.

`scripts/verify-native-action-io.mjs <agent-root> <hub-root> <dart-exe>` copies the
agent's isolated controller/reference scenarios to ignored scratch, substitutes
the built node client/transports, and executes the real native fixture. Sibling
checkouts are never edited. The run completed successfully on 2026-10-30:
the **built plug_node client and REST/socket/relay transports** traversed the
authenticated private Hub to a real Windows process. The retained scenario
assertions include exact binary output, input receipts, terminal deduplication,
disconnect/abandoned-read recovery and input progress during a waiting read.
The native matrix was repeated successfully after the final build and contract
corrections; log: `tmp/e2e-logs/alignment-native-final.log` (initial run:
`tmp/e2e-logs/alignment-native.log`). The adapter tests exercise the compiled client. The catalog also has [real n8n workflow coverage](#real-n8n-workflow). The binary helpers/UI metadata have
isolated n8n execution tests. No real database SQL-operation transaction was
executed; SQL evidence is contract and simulated transport testing.

The catalog native fixture requested one action per page and found both authorized fixture actions over REST, Socket and relay. See `tmp/e2e-logs/catalog-native.log`.

### Contract parity across repositories

Tests read the working files in sibling checkouts when present. A local edit in another repository can affect the result. Check the reported file and revision before updating a snapshot. Record which checkout was used when reporting results.

| Focused test                                                      | Local reference                                           | External reference                                                                            |
| ----------------------------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [SQL parity](../tests/internal/sqlContractParity.test.ts)         | [SQL snapshots](../tests/fixtures/sql-contracts/)         | Agent `docs/communication/schemas/`                                                           |
| [Bridge methods](../tests/internal/bridgeMethodInventory.test.ts) | [Method inventory](../tests/fixtures/bridge-methods.json) | Agent `docs/communication/openrpc.json` and Hub `src/shared/constants/agent_bridge_parity.ts` |
| [Action I/O](../tests/internal/actionIo.test.ts)                  | [Shared cases](../tests/fixtures/action-io-shared.json)   | Hub `contracts/action_io_shared_fixtures.json`                                                |

`PLUG_AGENT_ROOT` defaults to `../plug_agente` and `PLUG_SERVER_ROOT` to `../plug_server`. Set `REQUIRE_PLUG_AGENT_CONTRACT=1` or `REQUIRE_PLUG_SERVER_CONTRACT=1` to require the corresponding files. SQL snapshots compare parsed JSON, so a change in schema structure can fail parity even if the tested plans still validate. The separate Ajv/Zod cases exercise plan boundaries. Runtime checks also enforce row, binding and byte limits.

The agent reuses [`definitions.plan`](../tests/fixtures/sql-contracts/rpc.params.sql-operation-execute.schema.json)
for protected batches. The shared plan allows `protectedOperation: 1`, but
`sql.operation.execute` rejects that field. Validate direct calls against the
root schema. The [node validator](../shared/contracts/sqlOperation/params.ts)
enforces the same restriction.

For agents such as `dc1b8e19` that publish the plan inline, the parity test
reconstructs the earlier schema from the local plan without the batch marker.
It compares the entire document in both formats. All other SQL snapshots still
require an exact match after JSON parsing. Remove the inline comparison once
support for agents using that format ends.

## I/O continuity and queued commands

Each read page starts at the sequence after the requested cursor and advances one event at a time. A missing sequence invalidates the response before the client advances its checkpoint. A socket call waiting for write capacity retains its validated input. If its monotonic deadline expires before emission, it returns SOCKET_TIMEOUT with a known unsent outcome. Timeout after emission still requires reconciliation.

## Unavailable features

For error codes, safe metadata and recovery semantics, see [Unavailable features](./error-and-authorization-contracts.md#unavailable-features). The following results cover the packaged node and native agent fixtures.

### Native availability matrix

The compiled `plug_node` client sent 21 calls through an authenticated loopback Hub.
Each scenario ran over REST, `agents:command` and relay, with one client dispatch per
operation. The Hub companion counted the tested method on outbound agent
`rpc:request` frames separately from registration probes. The current fixture also
checked its native process-start counter before and after all refusals.

| Agent and operation                                                                           | Cases | Result at the node                                                     | Agent dispatches per call |
| --------------------------------------------------------------------------------------------- | ----: | ---------------------------------------------------------------------- | ------------------------: |
| v1.8.6 source, faithful run and SQL cancellation                                              |     6 | `CAPABILITY_UNAVAILABLE`, `not_advertised`                             |                         0 |
| v1.8.6 source, List Available Actions                                                         |     3 | `CAPABILITY_UNAVAILABLE`, `not_advertised` (`agentActions.catalog v1`) |                         0 |
| Current agent with I/O disabled before registration and SQL operations off, same two requests |     6 | `CAPABILITY_UNAVAILABLE`, `not_advertised`                             |                         0 |
| Current agent with I/O disabled after registration, send input                                |     3 | `CAPABILITY_UNAVAILABLE`, `disabled`                                   |                         1 |
| Current native dispatcher with `getExecution` deliberately omitted                            |     3 | `RPC_-32601`, method not executed                                      |                         1 |

The REST preflight returned HTTP 409. All availability refusals reported the agent
as origin and supplied safe reason and recovery details. All four scenarios
reported `retryable:false`, `effects_possible:false`, `outcome_unknown:false`.
When a disabled feature is omitted from the authenticated advertisement, the node
can only report `not_advertised`. The explicit `disabled` reason came from the live
handler before it accessed the journal. The reduced method registry is a separate
fixture for JSON-RPC method-not-found behavior. Generic timeouts retain their
uncertain outcome as covered by the transport tests.

The historical run used `plug_agente` tag `v1.8.6`, commit
`865a3d074e37fe28696d9a65e78e8151e179eb93`, with its native Dart transport,
capability provider and dispatcher. The historical fixture verifies package
version `1.8.6+1` and waits for `agent:ready`. Offline dependency resolution on
the available Flutter SDK adjusted `intl`, `matcher`, `meta`, `test`, `test_api`,
`test_core` and `vector_math`. This establishes compatibility for the compiled tag
source in this environment. An installed historical release binary was outside
the run.

The matrix exposed two integration failures. The node now handles a correlated
`relay:rpc.accepted` refusal immediately, and the Hub confirms `rpc:response`
with one explicit `null` argument as required by the historical Dart ACK callback.
Both agent versions completed registration, the error checks and orderly shutdown
with that Hub fix.

Use isolated agent checkouts and a Hub checkout with its dependencies installed.
Resolve each agent's dependencies with its matching Flutter SDK before running
the matrix. The runner uses `flutter test --no-pub`. The 21 cases also passed
with Hub `3d437b8`, Flutter 3.50.3 for the current agent and Flutter 3.47.5 for
v1.8.6. The historical dependency constraints conflict with Flutter 3.50.3's
test dependencies.

From the workspace root, run `npm run build`, then execute these commands
sequentially on Windows to avoid cache and SQLite contention.

```text
node scripts/verify-native-availability.mjs <current-agent-root> <hub-root> <current-sdk-dart.exe>
node scripts/verify-native-availability.mjs <current-agent-root> <hub-root> <historical-sdk-dart.exe> --historical-root <v1.8.6-root>
```

The [runner](../scripts/verify-native-availability.mjs) copies the
[v1.8.6 test](../tests/fixtures/homologation/agent_1_8_6_availability_test.dart)
from this repository for historical runs. The fixture preserves the source from
`plug_server` commit `0415001`. Both modes use the current agent's I/O harness
and the Hub's in-memory test server. Append `--prepare-only` to inspect the
generated files without starting the Hub or Flutter.

The runner uses disposable identities, a Hub in memory and private temporary manifests.
Safe per-call reports are written under `tmp/native-node-availability/` and
`tmp/native-node-availability-historical/` as `availability-report.json`.
This matrix exercises the packaged client and transports directly. SQL transactions on a live database are outside its scope.

### Real n8n workflow

The [importable catalog workflow](./workflow-examples.md#authorized-action-catalog) ran with `n8n execute` in the official n8n 2.45.7 container using the installed npm tarball. The workflow engine evaluated the second node's cursor expression and resolved Hub and agent credentials from its encrypted credential store. A private TLS proxy forwarded requests for the package's fixed Hub hostname to a local authenticated Hub and native Dart agent. The agent used its token repository and real scope and action allowlist checks.

The n8n execution database recorded `PlugCatalogSmoke` as `success` and `PlugCatalogDeny` as `error`. The first execution verified two distinct one-action pages, an authorized empty page and the non-retryable structured denial on Continue On Fail. The second execution stopped with the Portuguese catalog denial and CLI exit code 1. This workflow run covers REST. Socket and relay have the separate native transport evidence above.

Reproduce on Windows with Docker Desktop, Git OpenSSL (or `PLUG_FIXTURE_OPENSSL`), current Hub and isolated Flutter agent checkouts with their build dependencies, and the Flutter SDK's Dart executable. From the workspace root, build and pack the workspace into `tmp/n8n-catalog-workflow/`. Start a fresh `--rm` container with image `n8nio/n8n@sha256:9a8d8dcea75667496695d7810d7e1fe018a65efb36cc499d347f3931b3957b5d`, a `plug-catalog-n8n-*` name and `--add-host plug-server.se7esistemassinop.com.br:127.0.0.1`. Mount the tarball directory at `/inputs` read-only, publish no ports, and use `--entrypoint sh ... -c 'sleep 1800'`. Install the tarball into `/home/node/.n8n/nodes` with `npm init -y` and `npm install --omit=dev --legacy-peer-deps --no-audit --no-fund /inputs/<tarball>` there. Set `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` for this catalog-only fixture.

```text
node scripts/verify-n8n-catalog-workflow.mjs <isolated-agent-root> <hub-root> <dart.exe> <container-name>
```

The runner expects a fresh disposable container per invocation. Stop it after the test to discard its credential store and temporary TLS key. The safe execution summary is `tmp/n8n-workflow-harness/report.json`. The completed run is logged in `tmp/e2e-logs/n8n-catalog-final.log`.

On 2026-10-31, the same n8n 2.45.7 environment executed the remote action workflow over REST, Socket and relay. Each channel started a separate Windows echo process, sent five bytes with input sequence 0, and read the exact stdout bytes `00 ff 0d 0a 41` before cancelling the process with its input still open. A subsequent Get Execution returned `cancelled` and `flags.terminal = true` for the same execution ID on each channel. To reproduce, append `--actions` to the runner command above. The per-channel results are written to `tmp/n8n-workflow-harness/actions-report.json`.

For response-loss recovery, append `--recovery` in a fresh container. The loopback proxy disconnects the caller after the Hub replies to Run, Send Input and Read I/O on each channel. The workflow finds the running action by its original key, looks up the written receipt by message ID and resumes from the last confirmed sequence and stdout/stderr offsets. Only the read is repeated. All three streams returned `00 ff 0d 0a 41 00 80` exactly once, followed by EOF on stderr and a terminal event. The agent's process factory counted three starts across the three channels. The report is written to `tmp/n8n-workflow-harness/recovery-report.json`. The test keeps the n8n execution alive while its transport disconnects.

For a restart of the n8n service itself, append `--restart` in a fresh disposable container with `N8N_LISTEN_ADDRESS=127.0.0.1`. The test publishes a webhook workflow through the n8n CLI and uses startup activation (`N8N_USE_WORKFLOW_PUBLICATION_SERVICE=false`). For each channel, a webhook Wait node persists the execution after the first output page and the lost input response. The runner reads the sequence and both stream offsets from SQLite, kills the n8n server process group, starts a new server on the same database and calls the workflow's saved `$execution.resumeUrl`. It checks that the same n8n execution completes, the receipt and output belong to the original remote execution, and the agent starts exactly three processes across the three channels. The sanitized `tmp/n8n-workflow-harness/restart-report.json` records the old and new PIDs and checkpoints without resume URLs. This scenario covers an execution persisted at Wait in single-instance SQLite mode.

## Performance evidence

On Node 24.18.0 / Windows, 200 measured iterations after 10 warmups decoded and
validated a 256 KiB output page (349,988-byte uncompressed frame): median
2.46 ms, p95 4.71 ms, final process RSS 231,182,336 bytes. RSS is whole-process
resident memory, not per-page allocation or a regression comparison. Reproduce
with `node scripts/benchmark-action-io.mjs` after build. This measures no network,
database or native-process latency. Connection reuse is verified by a two-item
execution test (one factory invocation and one disposal), not claimed as a
measured end-to-end speedup. Native acceptance separately verifies control
progress while a long read is pending.

No production access, publication or feature activation is authorized. Local
fixtures/simulated transports are separate evidence from a real agent run.
Previous Hub/agent acceptance is not substituted for the node-specific evidence
above. The default-disabled production feature policy remains unchanged.

## Installed n8n acceptance for account credentials (2026-11-07)

The account credential source shipped in [3.9.0](../packages/n8n-nodes-plug-database/CHANGELOG.md#390). The test below used a pre-release tarball in an isolated n8n **2.45.7** container. Its development manifest still said **3.8.2**. The published 3.8.2 package lacks this option.

Eight Plug nodes executed through the real n8n CLI and encrypted credential store: Action I/O catalog and SQL Extensions health, each with account-only credentials, an ignored stale separate binding, an old workflow without the source parameter, and explicit separate credentials. All passed over REST. A synthetic TLS Hub was bound to the package's fixed hostname; the container's external network was disconnected before execution. No staging or Campo e Lavoura credentials were used.

The two [account-only importable examples](./workflow-examples.md#account-only-credentials) also passed in that installed runtime. The echo fixture splits the emoji across two Read I/O pages and verifies unchanged inputBase64, all 11 UTF-8 input bytes, output_complete and exit code 0. The SQL example reads health and source identity. Socket/relay credential selection and failure diagnostics are covered by automated transport-boundary tests, not by this REST-only installed-runtime fixture.

Reproduce with npm run test:n8n:credentials. Requires Docker, OpenSSL and registry access for installation. It creates and removes its own container, never reads .env or config.local.json, and writes a safe report to tmp/credential-source-n8n/report.json. The default image is n8nio/n8n:2.45.7; PLUG_N8N_TEST_IMAGE can select an already cached image, and the report records its actual n8n version. PLUG_FIXTURE_OPENSSL selects the OpenSSL executable when needed.

The connected n8n instance did not expose Agent Credential Source at review time. A new manual example draft was created with an explicit update blocker; the original remote-action workflow was not modified. The legacy MCP may automatically attach a separate credential while creating a draft: after updating the package, account mode ignores that binding. Remove the blocker only after the new field is available and the account's local token grants have been checked.

The 2026-11-07 usability acceptance also executed the echo example with `actionInputFormat: text` and a saved catalog resource locator, while the hidden manual Action ID deliberately pointed elsewhere. The installed n8n 2.45.7 runtime used the selected catalog ID and sent the exact 11 UTF-8 bytes of `ação 🌱`; full output and exit code 0 passed. The original Base64 example and legacy credential modes still passed. Dropdown pagination, empty pages, denial, connection cleanup and REST/Socket/relay selection are covered separately by regression tests; this installed-runtime check exercises the saved selection, not the browser dropdown UI.

### Draining Action I/O pages

Continue Read I/O using `next_sequence` and `next_offsets` until the `completed` event is consumed. Page-level `terminal` and `output_complete` describe process/capture state on the agent, not whether all output has been delivered. Require `completed.output_complete === true` and no `failure`; an incomplete completion is an error, not a reason to poll forever. An empty terminal page without a previously consumed completion must fail closed. Preserve byte order and decode UTF-8 only after joining the bytes.

On 2026-11-07, a manual run of the report workflow consumed 148,179 stdout bytes across 10 pages through sequence 24 (`completed`), with continuous offsets and exit code 0. Its response JSON parsed successfully and returned one PDF of 80,734 bytes; Poppler parsed and rendered all three pages. This validates delivery, not request correlation: the external generator logged a different request ID and one provider despite three providers in the workflow input, and separately reported failure to generate another layout. Those upstream discrepancies are not evidence of transport truncation. Temporary test nodes were removed.

The opt-in Read Complete Output operation was verified on 2026-11-07 in an isolated n8n 2.45.7 with the locally built package, synthetic Hub and filesystem binary storage. It consumed pages after capture had finished and recovered the exact UTF-8 echo from external binary references. REST, Socket and relay boundary regressions cover the additive output_drained field, separate completion pages, failed capture, missing completion, invalid checkpoint, byte/time budgets, cancellation, transport rejection and storage failure. An 8 MiB fixture verifies storage writes of at most 64 KiB and a returned reference manifest below 50,000 serialized characters; this is a bounded-buffer test, not a live TCP load benchmark. No production workflow was migrated to the new operation.
