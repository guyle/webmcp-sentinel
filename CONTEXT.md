# WebMCP Sentinel

A reference application demonstrating server-enforced authorization, approval, and audit controls around AI-agent-initiated actions in a Release Operations SaaS domain.

## Language

**Release**:
An immutable, versioned build artifact (e.g. `v1.4.2`). Not tied to any environment.
_Avoid_: Build, version, artifact

**Environment**:
A fixed deployment target: `development`, `staging`, or `production`.

**Deployment**:
A record of one Release being deployed to one Environment at a point in time. Has a status (`pending`, `succeeded`, `failed`) that, once `succeeded` or `failed`, never changes — retries and rollbacks always create a *new* Deployment row rather than mutating an old one, so deployment history is append-only.
_Avoid_: Deploy (as a noun)

**Active deployment**:
For a given Environment, the most recent Deployment with status `succeeded`. Not a stored field — always derived by querying, so there's nothing to keep in sync when a rollback supersedes it.

**Retry**:
Re-attempting a failed Deployment: deploying the *same* Release to the *same* Environment again.

**Rollback**:
Deploying an older, previously-successful Release back onto an Environment (in practice, production), creating a new Deployment and superseding the currently active one. Not a distinct "revert" mechanism — a Rollback is a Deployment like any other, just targeting an old Release.

**Rollback eligibility**:
A Release is a valid rollback target for an Environment only if it has a prior `succeeded` Deployment on that Environment and is not the currently active Release there.

**Incident**:
A record of an operational problem, scoped to an Environment and optionally linked to the Deployment that triggered it. Has a severity, status (`open`/`resolved`), and a list of free-text Comments.
_Avoid_: Ticket, issue (as in bug tracker)

**Comment**:
A free-text note attached to an Incident (author, body, timestamp). The canonical source of user-generated content in this project — treated as untrusted when surfaced to an agent.

## Personas and scopes

Seeded users have a fixed set of Scopes directly (no separate Role entity — three users, no RBAC admin surface needed).

**Developer**:
`{release:read}`. Can view but not act.

**Release Manager**:
`{release:read, deployment:retry, incident:create, staging:rollback}`. Owns day-to-day release operations up to and including staging rollbacks.

**Production Approver**:
`{release:read, production:rollback}`. Narrowly scoped to their one job — approving production rollbacks. Cannot retry deployments or create incidents.

**Scope**:
A single named permission a User holds (e.g. `production:rollback`). Checked server-side on every write-intent action, both at prepare time and at execution time.
_Avoid_: Permission (use Scope for the concrete named grant; "permission" is fine as a general word but Scope is the canonical noun)

## Tools and the approval pipeline

**Risk category**:
One of `read`, `write_low`, `write_high`. Derived server-side from the pair `(action, target Environment)` via a fixed lookup table — deterministic and never client-supplied, but not fixed per tool: a rollback is `write_low` against staging and `write_high` against production. `write_high` additionally requires a typed reason from the approver.

**Action**:
The canonical name of an operation as the server knows it (`deployment_retry`, `incident_creation`, `release_rollback`). Distinct from the tool name that exposes it (`prepare_deployment_retry`) — tools are the agent-facing surface, Actions are what policy and audit are written in terms of.

**Impact preview**:
A deterministic, server-derived summary of what a write-intent action would do, computed from current database state. Returned by `prepare_*` tools and re-derived (not reused) on every `prepare_*` call — never trusted as still-accurate once time has passed, which is why a stale Approval Request can't simply be re-approved (see Approval Request).

**Approval Request**:
Created by a `prepare_*` tool call. Holds the Impact Preview, target, canonicalized parameters, risk category, and its own expiry (15 minutes). States: `pending → approved | denied | expired`. Approving a `pending` request produces exactly one Approval Grant.
_Avoid_: Request (ambiguous with HTTP request)

**Approval Grant**:
Issued when a human approves an Approval Request. An opaque, single-use, CSPRNG-generated token bound to a SHA-256 hash of the canonicalized `{action, target, parameters}`, plus the approver's user ID and a short expiry (5 minutes). Atomically validated and consumed by the execute endpoint. Not a JWT or any self-verifying signed structure — deliberately just a random ID with a matching DB row, since atomic consumption already requires server-side state, so a stateless signed token would add complexity for no benefit.
_Avoid_: Token (use Approval Grant; "token" invites confusion with session/auth tokens)

**Idempotency Key**:
Client-generated value sent with a final write execution to make *legitimate* retries (e.g. a dropped network response) safe: resubmitting the same key returns the original cached result rather than executing twice. Distinct from Approval Grant single-use, which rejects outright rather than returning a cached result — see `docs/policy-model.md`. Whether a duplicate Idempotency Key returns the cached result or hard-rejects is a deploy-time policy setting, not fixed behavior.

**Correlation ID**:
Server-generated identifier spanning one full logical action (prepare → approve → execute) or one read call. Never supplied or echoed back by the client — generated when an Approval Request (or a read call) is created, copied onto its Approval Grant, and looked up (not re-sent) at execution time. Lets the audit UI show a complete trace and prevents a tampered client from mislabeling audit events.

**Audit Event**:
An append-only record of one step in the pipeline (requested, validated, authorized, approval created/granted/denied/expired/consumed, write attempted, write succeeded/failed). Never mutated or deleted.
