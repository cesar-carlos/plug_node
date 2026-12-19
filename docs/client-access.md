# Client Access

`Plug Database > Resource = Client Access` exposes the REST surface that the **client account** uses to discover agents, request access, and manage its own `Client Token` per agent. This guide covers each operation, the typical workflow patterns, and how the responses are shaped.

For the admin-side counterpart (approve requests, list / revoke clients on agents you own) see [User Access](./user-access.md).

## When to use

Use this resource when the n8n workflow runs **as a client** that needs to:

- discover which agents the client already has access to
- ask for access to a new agent
- look up access request status
- rotate or remove the `Client Token` used by SQL operations

All operations authenticate with the same `Plug Database Account API` credential used by the SQL resource. The client identity is implicit in the access token issued by `/client-auth/login`.

## Read the n8n output

List operations emit one item per record. Use `{{ $json.agentId }}` for the agent and `{{ $json.status }}` for its status. When **Include Plug Metadata** is enabled, `__plug` carries the operation, item index and pagination fields. An empty list emits zero items. If the workflow needs to handle an empty page, enable **Always Output Data** and check for a missing record before proceeding.

Request, revoke and token operations each emit a summary with `success`, `operation`, resource identifiers and `raw`. The examples below show selected fields. Keep both `clientToken` and `raw.clientToken` out of logs and shared outputs.

## Operations

### List Client Agents

`GET /client/me/agents`

Returns the agents the client currently has access to, with pagination.

Fields:

- `Agent Status`: `Active`, `Inactive`, or `All`
- `Search`: optional substring match against the agent name
- **Return All** to collect pages, or **Page** and **Page Size** for one page
- `Refresh Live Agent State`: optional flag to force the server to re-fetch the underlying agent metadata

Example n8n item with metadata hidden

```json
{
  "agentId": "uuid",
  "name": "Agent name",
  "status": "active",
  "isHubConnected": true,
  "hasClientToken": true,
  "profileVersion": 3,
  "createdAt": "2026-01-12T...",
  "updatedAt": "2026-05-26T..."
}
```

### Get Client Agent

`GET /client/me/agents/:agentId`

The node unwraps the agent returned by the Hub. Use the same top-level fields as in **List Client Agents**.

### List Access Requests

`GET /client/me/agent-access-requests`

Returns the access requests created by this client. Useful to monitor approvals or to reconcile workflow state with the hub.

Fields:

- `Request Status`: `Pending`, `Approved`, `Rejected`, `Expired`, `Revoked`, or `All`
- `Search`, `Page`, `Page Size`: standard list controls

Example n8n item with metadata hidden

```json
{
  "id": "request-uuid",
  "agentId": "uuid",
  "agentName": "Agent name",
  "status": "pending",
  "retryCount": 0,
  "requestedAt": "...",
  "createdAt": "...",
  "updatedAt": "...",
  "decidedAt": null,
  "decisionReason": null
}
```

### Request Agent Access

`POST /client/me/agents`

Requests access to one or more agents in a single call.

Fields:

- **Agent IDs** — add one **Agent ID** entry per target

Response shape:

```json
{
  "requested": ["uuid-a", "uuid-b"],
  "alreadyApproved": ["uuid-c"],
  "newRequests": ["uuid-a"],
  "reopened": ["uuid-b"],
  "debounced": []
}
```

Each list tells you what the server did with the input:

- `newRequests`: a fresh pending request was created
- `reopened`: a previously rejected/expired request was re-submitted
- `alreadyApproved`: the client already has access; no new request was needed
- `debounced`: the request was rate-limited; retry later

### Revoke Agent Access

`DELETE /client/me/agents/:agentId` (single) or `DELETE /client/me/agents` with body `{ "agentIds": [...] }` (batch).

Choose `Revoke Mode = Single Agent` for one agent or `Revoke Mode = Batch` for many. The single mode is preferred when revoking a specific agent because it produces a more precise audit trail.

Response shape:

```json
{
  "revokeMode": "single",
  "agentId": "uuid",
  "revokedCount": 1
}
```

For a batch, the summary includes the target list.

```json
{
  "revokeMode": "batch",
  "agentIds": ["uuid-a", "uuid-b"],
  "revokedCount": 2
}
```

The optional `response` field contains the Hub response body when available. `revokedCount` counts the requested targets. Check the access list to verify the result.

### Get Client Token

`GET /client/me/agents/:agentId/client-token`

Returns the stored token for this client and agent. If only its presence matters, use `hasClientToken` from **List Client Agents**.

Response shape:

```json
{
  "agentId": "uuid",
  "clientToken": null,
  "hasClientToken": false,
  "cleared": true
}
```

`clientToken` may be `null` when the client has not been issued a token yet.

### Set Client Token

`PUT /client/me/agents/:agentId/client-token`

Stores or clears the token on the Hub. To clear it, enable **Clear Stored Client Token**. The node sends JSON `null`.

Fields:

- `Agent ID`: target agent
- `Client Token` — required when **Clear Stored Client Token** is off

Response shape mirrors `Get Client Token`.

## Workflow patterns

### Bootstrap: ensure access before running SQL

1. `List Client Agents` to confirm the target agent is in the list.
2. If absent, `Request Agent Access` with the agent UUID.
3. Poll `List Access Requests` until `status = approved` or surface a notification.
4. Once approved, `Set Client Token` if the workflow manages tokens centrally.
5. Run `Plug Database > Resource = SQL` against the agent.

### Token rotation

1. Obtain the replacement token from the agent administrator.
2. If the workflow manages a Hub copy, use **Set Client Token** to replace it.
3. Update the relevant n8n credential and any SQL node overrides. Saving the Hub copy does not update the n8n credential.
4. Run **Validate Context** for SQL or **Validate Run** for an authorized action with the [selected credential source](./communication-alignment.md#workflow-use-and-safety).

### Decommission an agent

1. Confirm with `Get Client Agent` that the agent is still listed.
2. Run `Set Client Token` with **Clear Stored Client Token** enabled to forget the credential.
3. Run `Revoke Agent Access` to drop the access record.

## Error handling

Client Access calls share the same error contract as the rest of the node — see [Error and Authorization Contracts](./error-and-authorization-contracts.md). The most common categories here are:

- `401` — the client session expired; the node will refresh and retry once for safe operations.
- `403` — the agent owner blocked or removed access; no automatic retry.
- `429` / `503` — transient retries apply only to **safe/idempotent** operations (`list*`, `get*`). Mutations (`requestAgentAccess`, `revokeAgentAccess`, `setClientToken`) are not auto-retried on timeout/overload to avoid duplicate side effects.
- `COLLECT_PAGES_LIMIT_EXCEEDED` — list operations stop after 100 pages. Use `Page` and `Page Size` to paginate manually for very large workspaces.
