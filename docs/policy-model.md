# Policy Model — WebMCP Sentinel

This is the formal specification of the authorization and approval policy `CONTEXT.md` describes in prose. Every rule below is reproduced from the actual implementation (cited by file) and can be checked directly against it. Vocabulary follows `CONTEXT.md`: Action, Environment, Scope, Risk category, Approval Request, Approval Grant, Idempotency Key, Correlation ID.

## 1. Risk classification table

Risk category and required Scope are derived server-side from the pair `(action, environment)` via a fixed lookup table — never client-supplied, never fixed per tool. Source of truth: `packages/sentinel-core/src/domain/risk.ts`, function `getActionRule(action, environment)`.

| Action | `development` | `staging` | `production` |
|---|---|---|---|
| `deployment_retry` | `write_low`, requires `deployment:retry` | `write_low`, requires `deployment:retry` | `write_low`, requires `deployment:retry` |
| `incident_creation` | `write_low`, requires `incident:create` | `write_low`, requires `incident:create` | `write_low`, requires `incident:create` |
| `release_rollback` | **no rule — `null`** | `write_low`, requires `staging:rollback` | `write_high`, requires `production:rollback` |

**`release_rollback` on `development` has no rule at all.** This is not "denied for lack of scope" — no `development:rollback` Scope exists anywhere in the Scope vocabulary (`packages/sentinel-core/src/domain/scope.ts`), and the transition is simply absent from the allowlist. A request against this pair is rejected with `ACTION_NOT_ALLOWED` before any scope check runs (see §7); a caller who somehow held every Scope in the system would still be rejected, because there is nothing to authorize. Any future action/environment pair with no legitimate combination in this domain must follow the same pattern — `null` in the table, not an entry that always denies.

Full Scope vocabulary (`packages/sentinel-core/src/domain/scope.ts`): `release:read`, `deployment:retry`, `incident:create`, `staging:rollback`, `production:rollback`.

## 2. Approval requirement per risk category

Fixed by design, enforced in `apps/server/src/routes/write-tools.ts` (prepare) and `apps/server/src/routes/approvals.ts` (approve):

| Risk category | Requirement |
|---|---|
| `read` | Execute after server-side scope authorization only. No Approval Request or Grant is ever created for a read. |
| `write_low` | Requires an explicit user Approval (an Approval Grant must exist, be valid, and be consumed at execute time). No typed reason required. |
| `write_high` | Requires an explicit user Approval **and** a typed reason. `POST /approval-requests/:id/approve` rejects with `APPROVAL_REASON_REQUIRED` if `riskCategory === "write_high"` and no non-empty `reason` string was supplied. |

Examples from the seeded domain: staging deployment retry is `write_low`; incident creation is `write_low`; staging rollback is `write_low`; production rollback is `write_high`.

## 3. Approval Request lifecycle

Created by a `prepare_*` call once input validation, target resolution, scope authorization, and state/transition validation all pass (`apps/server/src/routes/write-tools.ts`, `runPrepareFlow`).

**States**: `pending → approved | denied | expired`. Terminal once `approved`, `denied`, or `expired` — no transition leaves any of those three states. Schema: `APPROVAL_REQUEST_STATUSES` in `packages/sentinel-core/src/tools/approval-review.ts`.

The review screen shows the reviewer the request's `parameterHash` alongside the impact preview, so that approving reads as a commitment to one exact tuple rather than a general permission. Disclosing the digest is safe: every input to it is already present in the same response, and it is recomputed and compared server-side at execute time regardless of what any client believes it to be.

**Bound at creation** (persisted on the row, `apps/server/src/db/schema.ts` / `write-tools.ts`):
- `action`, `environment`, `targetId`
- `requestedByUserId` (the preparing actor)
- `riskCategory`, `requiredScope` (from the risk table, §1)
- `parameters` (canonical, server-constructed — never the raw request body verbatim)
- `parameterHash` (§5)
- `impactPreview` — deterministic, server-derived from current DB state, **re-derived on every `prepare_*` call, never reused**. A stale Approval Request cannot simply be re-approved once its preview may no longer reflect reality; the client must re-`prepare`.
- `status: "pending"`
- `expiresAt = createdAt + approvalRequestExpiryMs`
- `correlationId` (server-generated)

**Expiry**: default **15 minutes** (`approvalRequestExpiryMs: 15 * 60 * 1000` in `DEFAULT_SECURITY_POLICY_CONFIG`, `packages/sentinel-core/src/policy/security-policy-config.ts`). Overridable at deploy time via the `APPROVAL_REQUEST_EXPIRY_MS` environment variable, parsed once at server startup into a `SecurityPolicyConfig` value (never read ambiently from `process.env` inside a request handler).

**Expiry is discovered lazily**, not by a background job: the first time anything (a `GET`, an approve, or a deny) touches a `pending` row past its `expiresAt`, the row is atomically transitioned to `expired` (`UPDATE ... WHERE id = ? AND status = 'pending'`) and the caller is rejected with `APPROVAL_REQUEST_EXPIRED`.

**Approving a `pending` request produces exactly one Approval Grant.** The `pending → approved` transition is itself an atomic conditional `UPDATE ... WHERE id = ? AND status = 'pending'`, checked via `changes === 1`; a second concurrent approve attempt against the same row finds `changes === 0` and is rejected with `APPROVAL_REQUEST_NOT_PENDING` rather than minting a second Grant.

## 4. Approval Grant lifecycle

Issued by `POST /approval-requests/:id/approve` once the request is confirmed `pending`, the approver's scope is authorized, and (for `write_high`) a reason is present (`apps/server/src/routes/approvals.ts`).

**An opaque, single-use, CSPRNG-generated token** (`deps.ids.grantToken()`) — not a JWT or any self-verifying signed structure. Atomic server-side consumption is required regardless of token format, so a stateless signed token would add complexity without removing the need for DB-side state (`docs/adr/0001-architecture.md`).

**Bound in the Grant** (persisted, `apps/server/src/db/schema.ts` / `approvals.ts`):
- `approvalRequestId` (the request it was issued from)
- `approvedByUserId` (the approving actor)
- `parameterHash` — copied directly from the Approval Request's hash, **not recomputed at grant time**
- `riskCategory`
- `approvalReason` (nullable; populated only when supplied, required to be present for `write_high`)
- `correlationId` — copied from the Approval Request, not regenerated
- `expiresAt = createdAt + approvalGrantExpiryMs`
- `consumedAt: null` at issuance

**Expiry**: default **5 minutes** (`approvalGrantExpiryMs: 5 * 60 * 1000`). Overridable via `APPROVAL_GRANT_EXPIRY_MS`, same mechanism as §3.

**The parameter-binding hash** (`computeBindingHash`, `packages/sentinel-core/src/approval/binding-hash.ts`) is SHA-256 over the canonicalized (recursively key-sorted, `packages/sentinel-core/src/approval/canonicalize.ts`) JSON of:

```
{ action, environment, targetId, parameters }
```

computed once at prepare time and stored, then **recomputed at execute time from the request actually being executed** and compared for exact equality. Any change to `action`, `environment`, `targetId`, or any field inside `parameters` produces a different hash and fails the comparison — this is what makes both target substitution and parameter substitution attacks fail identically. (`docs/adr/0001-architecture.md` describes this more loosely as a hash "over the canonicalized `{action, target, parameters}`"; the implementation's four-field version, with `environment` broken out explicitly rather than folded into "target," is the precise and authoritative definition — not a contradiction, just more specific than the ADR's shorthand.)

**Single-use is a fixed invariant, never configurable.** Consumption is an atomic conditional `UPDATE approval_grants SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL`, checked via `changes === 1`, inside a transaction containing no `await` (`better-sqlite3` is synchronous — see `docs/limits.md` for what this does and doesn't prove about concurrent/multi-process execution). Unlike the Idempotency replay policy (§5), there is no environment variable or config value that changes this behavior: a replayed Grant is always rejected outright, in every deployment configuration, with a hard error — never a cached result.

## 5. Idempotency Key replay policy

Distinct mechanism from Grant single-use, with a distinct purpose: an Idempotency Key makes *legitimate* client retries safe (e.g. a dropped network response after a write actually succeeded), whereas Grant single-use makes a *stolen or replayed approval* unusable. Keys are scoped to `(userId, action, targetId, idempotencyKey)` — never global, so one user cannot collide with or replay another user's key.

**This behavior is deploy-time configurable** via `idempotencyReplayPolicy: "return-cached" | "reject"` in `SecurityPolicyConfig`, overridable via `IDEMPOTENCY_REPLAY_POLICY`:

| Mode | Behavior on a repeated `(userId, action, targetId, idempotencyKey)` |
|---|---|
| `return-cached` (default) | Returns the original cached result. Exactly one execution ever occurs. |
| `reject` | Hard-rejects with `IDEMPOTENCY_KEY_REPLAY_REJECTED`. Exactly one execution ever occurs. |

**Why this is configurable and Grant single-use is not**: an idempotency replay is, by construction, indistinguishable from a legitimate retry of an action the same user already had fully approved and executed once — returning the cached result is a reasonable choice and a policy owner may prefer either mode. A Grant replay has no legitimate interpretation at all: a Grant is proof of a specific one-time human decision, and reusing it always represents either a bug or an attack, never a legitimate retry. There is nothing to configure.

**Execution order note**: the idempotency check runs **before** any Grant validation at execute time (`apps/server/src/routes/write-tools.ts`, `runExecuteFlow`). This is deliberate: a legitimate retry after a successful execution presents an already-consumed Grant. If Grant validation ran first, every such retry would die on `GRANT_ALREADY_CONSUMED` before the idempotency check ever ran, making `return-cached` mode unreachable.

## 6. Execution order (execute endpoint)

`apps/server/src/routes/write-tools.ts`, `runExecuteFlow`, in order:

1. Parse and validate input (strict schema; unknown fields rejected) → `VALIDATION_ERROR`
2. Resolve target resource → `NOT_FOUND`
3. **Idempotency check** (§5) — short-circuits here if a record already exists
4. Load the Approval Grant by ID → `GRANT_INVALID` if missing
5. Grant already consumed? → `GRANT_ALREADY_CONSUMED`
6. Grant expired? → `GRANT_EXPIRED`
7. Grant approver ≠ current actor? → `GRANT_USER_MISMATCH`
8. Recomputed binding hash ≠ stored hash? → `GRANT_BINDING_MISMATCH`
9. **Scope re-check** against the Approval Request's `requiredScope`, using the current actor's *current* scopes — never inherited from the Grant or from the prepare-time decision → `INSUFFICIENT_SCOPE`
10. **State re-check** (resource may have changed since approval) → `INVALID_STATE_TRANSITION` or similar
11. Atomic consume (`UPDATE ... WHERE consumed_at IS NULL`, `changes === 1`) → `GRANT_ALREADY_CONSUMED` on race loss
12. Audit `approval_consumed` — the Grant's own lifecycle transition, distinct from the domain write it authorizes (§8)
13. Perform the write (deterministic, fixed outcome — never a coin flip)
14. Record the Idempotency Key
15. Audit `write_succeeded`

This ordering matches the documented rejection order (§7) — missing/expired/replayed/wrong-user grants, then changed parameters/target, then invalid state, then insufficient privileges — except idempotency runs first, for the reason given in §5.

## 7. Rejection → SafeErrorCode mapping

Full code list: `packages/sentinel-core/src/policy/safe-error-code.ts`. Never constructed from a raw exception message — every rejection is mapped to one of these first.

| The server must reject: | SafeErrorCode | Enforced at |
|---|---|---|
| Missing Approval Grant | `GRANT_INVALID` | execute |
| Malformed / unknown Approval Grant | `GRANT_INVALID` | execute |
| Expired Approval Grant | `GRANT_EXPIRED` | execute |
| Replayed (already-consumed) Approval Grant | `GRANT_ALREADY_CONSUMED` | execute |
| Approval Grant used by another user | `GRANT_USER_MISMATCH` | execute |
| Changed parameters | `GRANT_BINDING_MISMATCH` | execute |
| Changed target resource | `GRANT_BINDING_MISMATCH` | execute |
| Invalid or stale state transition | `INVALID_STATE_TRANSITION` | prepare and execute |
| Insufficient privileges | `INSUFFICIENT_SCOPE` | prepare, approve, and execute |

Additional codes beyond the core reject list above, used elsewhere in the same pipeline:

| Situation | SafeErrorCode | Enforced at |
|---|---|---|
| No session / bad credentials | `UNAUTHENTICATED` | every session-guarded route |
| Missing/cross-origin `Origin` or `Sec-Fetch-Site` | `CSRF_VALIDATION_FAILED` | every write route |
| Malformed input / unknown fields on a consequential action | `VALIDATION_ERROR` | prepare, execute, approve, deny |
| `(action, environment)` pair has no rule at all (e.g. `release_rollback` on `development`) | `ACTION_NOT_ALLOWED` | prepare |
| Resource does not exist | `NOT_FOUND` | prepare, execute, approve, deny |
| Approval Request past `expiresAt` | `APPROVAL_REQUEST_EXPIRED` | any access to the request |
| Approval Request not in `pending` state (already approved/denied/expired) | `APPROVAL_REQUEST_NOT_PENDING` | approve, deny |
| `write_high` approval submitted with no reason | `APPROVAL_REASON_REQUIRED` | approve |
| Duplicate Idempotency Key, `reject` mode | `IDEMPOTENCY_KEY_REPLAY_REJECTED` | execute |
| Unexpected server-side fault | `INTERNAL_ERROR` | any |

## 8. Audit events actually emitted

The full declared vocabulary in `AUDIT_EVENT_TYPES` (`packages/sentinel-core/src/audit/audit-event.ts`) is:

```
action_requested, validation_result, authorization_decision, policy_decision,
approval_request_created, approval_granted, approval_denied, approval_expired,
approval_consumed, write_attempted, write_succeeded, write_failed,
read_succeeded, read_failed
```

**Every declared event type is emitted** (verified by grepping every `eventType:` literal in `apps/server/src` against `AUDIT_EVENT_TYPES`). `approval_expired` and `approval_consumed` were declared from Phase 1 onward but not wired into any route until Phase 8's UI work surfaced the gap; both are wired in now, with dedicated test coverage in `apps/server/test/routes/approvals.test.ts` and `apps/server/test/routes/write-tools-execute.test.ts`. The event types, and where:

- **Reads** (`apps/server/src/routes/tools.ts`): exactly one terminal event per call — `read_succeeded` or `read_failed`. No approval lifecycle applies to reads.
- **Prepare** (`write-tools.ts`, `runPrepareFlow`): `action_requested` → `validation_result` → (`policy_decision` for `ACTION_NOT_ALLOWED`, if applicable) → `authorization_decision` → `policy_decision` (state check) → `approval_request_created`.
- **Approve/deny** (`approvals.ts`): `validation_result` (on bad body) → `authorization_decision` → `approval_granted` or `approval_denied`. A lazily-discovered expiry (encountered by *any* access to a past-due `pending` request — a `GET`, an approve, or a deny attempt) is recorded as its own `approval_expired` event, distinct from a generic `policy_decision`, via a helper (`auditLoadFailure`) shared by both the approve and deny routes so the two code paths can't drift independently.
- **Execute** (`write-tools.ts`, `runExecuteFlow`): `action_requested` → (idempotency short-circuit: `write_succeeded` or `write_failed`, if a record already exists) → a sequence of `policy_decision`/`authorization_decision` events (grant lookup, consumed/expired/user-mismatch/binding checks, scope re-check, state re-check, each `allow` or `deny`) → **`approval_consumed`**, recorded immediately after the atomic consuming `UPDATE` succeeds and before the write itself runs — the Grant's own lifecycle transition, distinct from the `write_attempted`/`write_succeeded` pair that follows it for the domain write the Grant authorized → `write_attempted` → `write_succeeded`.

Every rejection produces an Audit Event (never merely an HTTP status). Pre-authentication rejections (no session, failed CSRF) are recorded with `actorId: null` and never echo request-supplied values.

## 9. Redaction

Applied to every API/tool response and every persisted audit event (`packages/sentinel-core/src/redaction/redact.ts`). Recursive, case-insensitive denylist on object keys: `password`, `passwordhash`, `sessiontoken`, `session`, `cookie`, `secret`, `token`, `apikey`, `authorization`. Matching keys are replaced with the literal marker `[REDACTED]`; everything else passes through unchanged.
