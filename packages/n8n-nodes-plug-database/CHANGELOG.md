# n8n-nodes-plug-database

## 3.10.0

### Minor Changes

- 9473c3b: Add Describe Query and opt-in read-only SQL execution with independent Hub negotiation and single dispatch. Preserve reported column metadata on aggregated output and support fixed read-only settings for SQL capabilities in MCP Server.

## 3.9.8

### Patch Changes

- 80735cb: Defer Tools loading until first use in Plug Database and MCP Server. Reuse repeated JSON Schema and JSONata compilations within an execution, reduce repeated SQL checks for serial batches and guided commands, and avoid rebuilding shared Socket chunk metadata.

## 3.9.7

### Patch Changes

- d11d208: Reuse the identity checks for durable SQL results and Action I/O receipts while keeping request credentials and context out of those responses.

## 3.9.6

### Patch Changes

- 5dac4f7: Share validation between SQL source discovery and schema inspection while preserving their distinct request fields. Use a common cancellation path for Socket deadlines and periodic checks.

## 3.9.5

### Patch Changes

- 0cd39bb: Correlate Socket discovery and batch replies across Hub versions, prevent SQL replay after ambiguous service failures, preserve cancellation tokens and validate legacy RPC metadata, pagination and payload limits before dispatch.
- 1d67559: Remove the runtime dependency on jose for JWT inspection and share native image processing between barcode and image tools. Preserve decoding errors and barcode rotation and threshold retries.

## 3.9.4

### Patch Changes

- 7885145: Classify Socket probe, command and reconnect outcomes before applying fallback or retry policy. Keep the original transport errors and clear failed relay conversations for both single and batch requests.

## 3.9.3

### Patch Changes

- 2cdde94: Validate legacy SQL options, batch sizes and ordering, and bulk column definitions before REST or Socket dispatch in guided and advanced modes. Preserve valid zero defaults and report invalid fields instead of silently dropping them.
- ba0b69b: Settle pending Socket Event Trigger retries when a workflow stops during backoff. Centralize Socket deadline cleanup and preserve self-hosted tool limits and AI tool visibility.

## 3.9.2

### Patch Changes

- 552e157: Clarify account credential checks for unauthorized agent health queries and missing catalog resources. Preserve remote error codes and effect metadata without suggesting action execution recovery for health reads.

## 3.9.1

### Patch Changes

- fc30e36: Fix local SQL analysis so quotes and comment delimiters inside comments cannot hide mutations or required named parameters, and comments do not merge SQL keywords. Share lexical masking between guided SQL validation and performance hints, including nested block comments, without rewriting dispatched SQL.

  Preserve the first cancellation or timeout reason while Read Complete Output finishes an in-flight binary storage write. Keep the checkpoint aligned with stored bytes across REST, Socket and relay.

- fc30e36: Reduce repeated SQL hint analysis, binary input buffer copies, and temporary allocations when admitting waiting Socket/relay readers. Preserve existing limits, credentials, transport behavior and workflow outputs, with regression coverage for reused binary buffers, reader capacity and full-page validation before output storage.

## 3.9.0

### Minor Changes

- f5916f8: Allow Action I/O and SQL Extensions to use the account credential's default agent ID and local client token through an explicit Agent Credential Source option. Preserve separate agent credentials as the default for existing workflows, with no fallback or mixing of credential sources across REST, Socket and relay.

  Add source-aware configuration and authorization diagnostics, account-only importable examples, and a disposable installed-n8n acceptance harness covering legacy bindings and UTF-8 echo output.

- f5916f8: Add explicit UTF-8 text input and a paginated authorized-action selector using the configured credential source and REST, Socket or relay channel. Preserve manual Action IDs, expressions and Base64 defaults for existing workflows. Clarify credential labels, byte limits, idempotency/checkpoint help and operation-specific recovery guidance without automatic replay.
- f5916f8: Add the additive output_drained indicator to Read I/O and an opt-in Read Complete Output operation. Drain bounded pages into externally stored n8n binary chunks, return resumable checkpoints on limits, interruption or failure, and preserve existing operation defaults and transport contracts.

### Patch Changes

- f5916f8: Explain Action I/O request deadlines with actionable connection and version checks,
  operation-specific recovery, and no execution reconciliation for catalog or
  preflight validation. Preserve operation context for malformed responses and keep
  technical codes, effect uncertainty and automatic replay policy unchanged.
- f5916f8: Explain expired catalog requests with connection, queue/cancellation and possible server-agent clock synchronization guidance. Remove execution reconciliation advice from listAvailable while preserving mutation recovery and the no-replay policy.
- f5916f8: Clarify that Action I/O readers must consume the completed event before accepting output. Fix the importable workflow example and cover capture completion before all output pages are delivered, including UTF-8 boundaries and incomplete capture.

## 3.8.2

### Patch Changes

- 7175f9e: Stop scheduling input items after a parallel execution failure and wait for active work before returning the error. Preserve ordered delivery of large result arrays without argument-limit failures or intermediate array copies.

  Classify read-only REST failures without reporting possible mutations and share method classification with Socket and relay, including SQL inspection and agent health. Count UTF-8 input bytes without allocating a temporary buffer during binary base64 decoding.

  Evaluate SQL parallelism using each item's operation and input mode, exclude SELECT INTO from automatic read-only hints, and defer malformed JSON errors to per-item execution so continue-on-fail works. Reuse allocation-free UTF-8 size checks for base64 text encoding and decoding.

  Reject coalesced batches with mismatched agents, client credentials, operations, modes or channels before dispatch, and preserve per-item errors by disabling coalescing for continue-on-fail. Enforce the merged command ceiling before mapping commands and replace sampled bulk insert size estimates with bounded exact UTF-8 JSON counting.

  Validate RPC response and agent identities across REST, Socket and relay while preserving correlated legacy envelopes, numeric IDs and confirmed hub IDs. Enforce per-command row limits on unary relay batch responses and close failed conversations before returning errors.

  Reject duplicate IDs in relay batch acceptance before registering waiters, and enforce complete REST and Socket batch responses while preserving notifications and legacy ID handling.

  Prevent dispatch of cancelled relay commands and batches, count direct Socket batch rows against buffer limits, and reject notification acknowledgements in place of expected RPC results.

## 3.8.1

### Patch Changes

- 973ed58: Explain which action permission and scopes to check when the agent denies a remote action preflight.
  Guide users to check the agent, action and optional trigger when preflight returns NOT_FOUND.
  Reject invalid read offsets before dispatch and report possible side effects only for dispatched mutations on Action I/O disconnects.
  Show only the input fields used by the selected Action I/O operation and format.

## 3.8.0

### Minor Changes

- f87e8da: Add List Available Actions to Agent Action I/O. Workflows can discover authorized saved actions one page at a time over REST, Socket or relay and continue using the returned cursor.

  When the agent denies catalog access, show the operator which local credential permissions to check and preserve the structured authorization error in Continue On Fail output.

- f87e8da: Add guided faithful Agent Action I/O, a separate agent credential, byte-preserving binary input/output and caller-owned recovery checkpoints over single-dispatch REST, Socket and relay. Add bounded source inspection, agent health and durable SQL operation execution/get/cancel with method-specific validation and no replay or transport fallback. Preserve structured uncertainty and SQL cancellation credentials. Existing SQL workflows and installed node identities remain compatible.

### Patch Changes

- f87e8da: Reject mismatched relay agents and ignore Socket responses received before dispatch. Preserve uncertain command outcomes across transports and disconnect even if relay cleanup fails. Reject inherited method names before dispatch and count validated base64 output bytes without decoding them again.
- f87e8da: Present safe Portuguese diagnostics for unavailable, disabled, incompatible and unimplemented agent features across I/O, SQL extensions and legacy transports. Preserve structured error codes and recovery metadata without leaking native error prose or retrying availability failures. Explicit JSON-RPC method-not-found responses indicate non-execution; missing capabilities and timeouts do not imply an outdated agent or absence of effects.

  Handle a correlated `relay:rpc.accepted` refusal immediately so it reaches the caller with its Hub diagnostics instead of timing out while waiting for a result.

- f87e8da: Update stable runtime and development dependencies, including Playwright, jose, marked, to-words, the Zod 4 alias, n8n tooling, ESLint, and Vitest. Preserve the Zod 3 host peer and Node 24 type compatibility. Normalize uncaught execution errors at node boundaries, validate pinned self-hosted runtime dependencies, and update the native compatibility installation profiles. Refresh transitive resolutions and constrain qs to its corrected version.

  Adopt corrected Portuguese number wording from to-words 7.4.1: for example, 1001 now returns "Mil E Um" instead of "Mil Um". Node operations and parameters remain unchanged.

- f87e8da: Reduce npm package size by excluding development JavaScript source maps from the published tarball while retaining them in local builds. Preserve runtime JavaScript, declarations, JSON assets, icons, dependencies, and registered nodes/credentials. Validate that every built artifact except these maps is included in the tarball.
- f87e8da: Enforce MCP call budgets across input items, reject invalid budget configuration, and fail when an explicitly configured AI Hub cannot be resolved. Move MCP orchestration into shared helpers and strengthen architecture, coverage, and release validation.

## 3.7.0

### Minor Changes

- 22ac2a3: Separate hub wait, transport margin and connection deadlines, with an explicit 30-second default hub wait and SQL-aware batch/bulk timeouts. Validate incoming socket frames once per connection, reserve pending memory before decoding, isolate command ownership and agent stream hints, and cancel pending pulls and response work on completion or failure. Retain correlated inactivity timeouts for active streams, existing wire formats and the prohibition on ambiguous SQL retries. Bound gzip output while inflating, select measured gzip level 3 and add repeatable concurrency and compression measurements.

### Patch Changes

- 22ac2a3: Align PayloadFrame compression with the hub inflation limit and reject oversized payloads before allocation. Enforce required signatures on legacy consumer JSON, reuse renewed sessions for late parallel auth failures, and isolate command activity and timing metrics on shared sockets. Reject aborted or failed streams before returning partial data. Avoid automatic SQL redispatch after REST timeouts, HTTP 5xx, ambiguous transport failures, or rejected stream pulls.
- 22ac2a3: Update runtime dependencies and compile the package with TypeScript 7 while preserving CommonJS loading and the existing node, credential, and JSON-RPC contracts. Keep Zod 3 for n8n peers and use an isolated Zod 4 alias for Plug validation, preserving public error messages and SQL refinements. Adapt PDF.js cleanup to release loading resources on success and failure, and validate installed packages with both supported n8n-workflow profiles.

## 3.6.0

### Minor Changes

- 806601e: Automatic AI Hub → MCP Server wiring: Hub emits a `wiring` block; MCP Server inherits forbidden names and max tool calls from input/`aiHubNodeName` when params stay at defaults. CI early format job, version-PR Check Runs, Linux baseline calibration artifact, staging e2e hub, pack-size warnings, and expanded socket unit coverage.

## 3.5.0

### Minor Changes

- cfa54a4: Improve Plug MCP Server / AI Hub UX and harden capability governance: visual capability builder, validate operation (rejects admin capabilities), multi-item execution, capability-name dropdown, resource-mapper params, optional audit on output, pilot pack examples, stricter maxRows / filter / SQL-binding checks (string-literal aware), Tools staticParams precedence, blank required-string rejection, case-insensitive column masking on SQL and Tools, and tool-call budget defaulting omitted count to 1 when a max is set.

### Patch Changes

- e9d2a89: Speed up PayloadFrame HMAC verify (raw digest compare) and JSON parse (Buffer path), raise parallel chunk decode overlap to 8, and extend `bench:payload-frame:check` with async decode cases plus a refreshed baseline to catch performance regressions.
- e9d2a89: Harden Socket SQL/relay and Socket Event Trigger: serialize relay executes per agent, defer transport dispose under refcount, map classic batch accept failures, clean batch response listeners on timeout, reject orphaned parallel chunk decodes, serialize trigger reconnects with single circuit accounting, fix dropOldest with maxQueueSize=0, persist event-id dedupe across reconnects, and recreate idle sockets on JWT rotation.

## 3.4.0

### Minor Changes

- f5b0f51: Improve socket/relay throughput and streaming reliability: overlap PayloadFrame chunk decodes with ordered merge, strip stream_id once, cache accepted hub request ids, sync encode tiny stream-pull frames, soft-JWT auth update without reconnect, and aggregate seeded streams inside relay batches. Automatically omit relay fastPath for all sql.execute / sql.executeBatch commands so inadvertent agent streams can pull reliably. Align workspace/docs to Node 24.18.0.

## 3.3.1

### Patch Changes

- 7aca81c: Harden Plug MCP Hub governance and execution: SELECT-only SQL capabilities, unified effective maxRows for truncation, forbidden/admin capability filtering on tools/list and tools/call, friendly error mapping without technical leaks, Tools provider support in MCP Server V1, AI Hub maxToolCallsPerTurn clamping, and optional per-turn tool-call budget enforcement on the MCP Server.
- 8837c10: Harden Plug server communication retries and socket safety: no double-execution on socket timeouts or agents:command→relay fallback after emit; auto-omit relay fastPath for streaming-capable commands; refresh TOKEN_EXPIRED without HTTP status; fix stream credit races and pull abort accounting; clear stuck Socket Event Trigger reconnecting flag; gate Client/User Access transient retries to safe list/get ops; map HTTP timeouts to PlugTimeoutError; parse Retry-After HTTP-dates and cap delays; treat RPC -32013 as retryable; align consumer/relay app:error retryable codes; trim PayloadFrame signature key_id on encode.

## 3.3.0

### Minor Changes

- 77e7f48: Add Plug MCP Server and Plug AI Hub nodes for governed AI capability exposure via MCP-style tools/list and tools/call contracts.

## 3.2.0

### Minor Changes

- 39d77bf: Add bounded parallelism for safe read-only SQL input items via `executePerInputItem`, with `Max Parallel Input Items` node option, Auto Performance Hints, and hub inflight caps.
- 39d77bf: Improve socket performance defaults: adaptive stream pull window (`0` omits explicit override), honor configured pull window above agent recommendation, relay fast path default on typeVersion 1, omit traceId on relay command frames, and sample-based bulk insert size validation.
- 921e1fd: Add Auto Performance Hints (default on) for Socket SQL streaming and read-only batch parallelism, validate bulk insert against hub row/size limits before dispatch, and align relay stream pull window fallback to 256.

## 3.1.0

### Minor Changes

- 27f9527: Align the Plug Database node with hub contracts: emit one synthetic Aggregated JSON item when SQL returns zero rows, add guided `sql.bulkInsert`, expose `prefer_db_streaming` and batch parallel read options, map `replay_detected` (-32014) errors clearly, and decode PayloadFrame-wrapped `agents:command` socket responses for typeVersion 2.

### Patch Changes

- 27f9527: Add transient hub retries for SQL and metadata operations, reuse relay socket connections across items, optional Execute Batch input coalescing, and transport metrics in Plug metadata.
- Split oversized shared and node modules for maintainability. Improve socket reliability and performance with settled response handling, idle command timeouts, separate connect timeout, JSON-RPC id rotation on retry, relay managed transport reuse, O(n) stream row merge, relay metrics parity, safer n8n error output, and expanded tests.
- 27f9527: Extract guided SQL command builders into shared modules, add unit tests for hub SQL options and batch/bulk/cancel payloads, and extend live E2E suites for `sql.executeBatch`, hub options, and gated `sql.cancel`.

## 3.0.1

### Patch Changes

- Harden Plug session refresh to reduce avoidable auth churn.
  - Reuse access tokens until shortly before expiry instead of refreshing on every socket reconnect.
  - Centralize refresh scheduling in `sessionRefresh` with clearer error mapping for expired or invalid sessions.
  - Align socket error codes when refresh fails so workflows can branch on stable `PlugError` codes.
  - Add regression tests for token expiry boundaries and refresh backoff behavior.

## 3.0.0

### Major Changes

- dcfd49b: Audit hardening release. Three-pass review against the project rules. 28
  findings, all addressed. Quality gate green: 390 tests, lint, typecheck, build.

  ### Breaking changes
  - **Plug Tools / Encrypt Text**: PBKDF2 iteration count is now 600.000
    (was 120.000) to align with OWASP 2023 guidance. The encryption envelope
    now exposes the `iterations` field so Decrypt Text can decode payloads
    produced by older versions. Workflows that persist only `ciphertext`,
    `iv`, `salt` and `tag` without `iterations` will keep decoding using the
    legacy 120k default, but ciphertexts produced by 3.0.0 require the full
    envelope (including `iterations`) to be decrypted.
  - **Plug Tools / Validate Client Token**: the `valid` flag now reflects
    warnings consistently. Tokens shorter than 16 characters now return
    `valid: false` together with a warning (previously `valid: true` with a
    warning). Long tokens (> 4096) keep returning `valid: false`. Workflows
    relying on `valid: true` for short tokens must read `warnings` instead.
  - **HTTP transport**: when the underlying n8n HTTP helper returns a
    response without a numeric `statusCode`, the requester now throws
    `PlugError({ code: "HTTP_RESPONSE_MISSING_STATUS" })` instead of
    silently treating it as `200`. This surfaces malformed responses
    earlier instead of corrupting downstream parsers.

  ### Bug fixes
  - Stream Pull responses with no `requestId` or `streamId` now fail fast
    with the error code returned by the server instead of being silently
    ignored until the timeout fires.
  - Chunk row merging in relay and consumer socket sessions is now
    immutable; the shared response object is no longer mutated.
  - `continueOnFail` error output on the Plug Database node is now the
    same structured serializer used for per-item errors.
  - `csvToJson` no longer aborts on non-fatal `FieldMismatch` warnings
    from Papa Parse, so CSVs with variable row widths parse successfully.
  - `validateJsonSchema` accepts boolean schemas (`true` / `false`) as the
    JSON Schema specification requires.
  - Login / refresh helpers no longer carry dead `isRecord` guards.
  - `relay:conversation.started`, `agents:command_stream_chunk` and
    `agents:command_stream_complete` payloads are now strictly validated.
  - `connectErrorEvent` is now handled in the consumer command main loop.
  - `PlugValidationError` and `PlugTimeoutError` now honor the full
    `PlugErrorOptions` shape (including `technicalMessage`) instead of
    routing every option into `details`.

  ### Performance and security
  - PBKDF2 raised to 600k iterations (see breaking changes above).
  - Relay streaming now uses `decoded.frame.originalSize` from the
    PayloadFrame envelope instead of re-serialising every chunk to JSON.
  - `collectAllPages` is bounded by `MAX_COLLECT_PAGES = 100` and throws
    `COLLECT_PAGES_LIMIT_EXCEEDED` when the server returns a runaway
    `total`.
  - `base64DecodeToBuffer` now accepts the base64url alphabet (`-`, `_`)
    so JWT and webhook payloads decode cleanly.

  ### Standards and DRY
  - Shared `rest/parseHelpers.ts` centralizes record / string / number
    validators; client and user access modules dropped the duplicates.
  - REST list parsers no longer spread the raw record into the response,
    preventing unknown server fields from leaking into n8n output.
  - Three `SocketIo*Transport` wrappers were collapsed into
    `createSocketIoTransport(...)` plus a single transport class.
  - `buildAdvancedCommand` replaced a seven-level ternary chain with
    `operationOptionsCollectionMap`.
  - `revokeClientAgentAccess` now computes `isRevokeSingle` once.
  - `createControlError` and `createPublishedError` were collapsed into
    `buildSocketAckError`.
  - `safeStringify` was renamed to `stringifyJson` to drop the misleading
    "safe" prefix.
  - `DigestEncoding` was moved to the top of `security.ts`.

  ### Tests
  - 23 new regression tests across `parseHelpers`, `resourceClient` page
    guard, custom socket events REST parser, relay validation regressions
    and consumer stream-pull fail-fast scenarios.
  - The conditional skip in `plugToolsPdfSmoke.test.ts` is now documented
    (enable with `PLUG_TEST_REAL_PDF=1`).
  - Cleaned three unused identifiers reported by an expanded ESLint sweep
    across `tests/`, `scripts/` and `shared/`.

## 2.1.1

### Patch Changes

- 4b3c3ba: Harden socket command correlation, PayloadFrame decoding, auth reconnect, trigger backpressure handling, protocol versioning, socket runtime metrics, and guided SQL UX validation.

## 2.1.0

### Minor Changes

- **Workflow migration:** remap legacy workflow credential keys (`plugDatabaseAdvancedApi`, `plugDatabaseApi`, `plugDatabaseClientApi`, `plugDatabaseUserApi`) to `plugDatabaseAccountApi` when running `migrate:workflows`. Add `--backup` and `--output-dir` for safer in-place or side-by-side JSON writes; document `--check` for CI.

- **Tooling and CI:** add `verify:doc-links` for relative Markdown link checks and include it in `npm run verify`. Tighten `verify:surface` Markdown scanning with explicit README allowlists. Run the Publish workflow after a successful `push` CI on `main`/`master`; keep full `verify` and `pack:check` on `workflow_dispatch`.

- **Documentation:** reorganize `docs/socket` (glossary, importable example workflows, cross-links, post-import checklist). Add `.node-version` (22.22.0) alongside `.nvmrc` and `engines`.

## 2.0.0

### Major Changes

- 200779f: Unify every authenticated Plug node around the shared `Plug Database Account API` credential, remove the legacy access-only and socket publisher compatibility nodes, and treat simultaneous installation of the public and advanced packages as unsupported.

## 1.4.2

### Patch Changes

- Improve custom socket event publish metadata and harden socket event session ordering.

  Published socket events now expose `requestId`, `idempotentReplay`, and delivery status metadata in node output.
  The socket session flow also avoids dropping events that arrive immediately after subscription acknowledgement and disconnects transports cleanly on readiness timeouts.

## 1.4.1

### Patch Changes

- b60d23b: Bundle Playwright Chromium for PDF rendering, switch the default browser channel to Auto, add the generic `PLUG_TOOLS_BROWSER_EXECUTABLE_PATH` alias, and return actionable browser setup errors instead of raw Playwright launch failures.

## 1.4.0

## 1.3.0

### Minor Changes

- 5c7f2de: Expose PDF, barcode, and socket event publishing under the consolidated Plug Database Tools resource.

## 1.2.0

## 1.1.2

### Patch Changes

- Refresh the main node icons with the packaged Plug blockchain artwork so published builds pick up the updated branding reliably.

## 1.1.1

### Patch Changes

- Consolidate the public nodes around Resource-based navigation while keeping legacy access nodes hidden for compatibility.

## 1.1.0

### Minor Changes

- Add client and user access nodes, SQL agent and token overrides, and the new consumer socket transport with relay compatibility fallback.

## 1.0.0

### Major Changes

- 34ac072: Prepare GitHub Actions provenance publish after initial npm release

### Patch Changes

- d383dd3: Establish Changesets-based version control and release automation for the Plug Database workspace packages.
