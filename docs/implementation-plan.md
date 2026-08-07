# Implementation Plan

Derived from `docs/brief.md` and `docs/adr/0001-architecture.md`. Vocabulary follows `CONTEXT.md`.

This plan sequences the work and — more importantly — fixes the **seams** the system is tested at before any code is written, because for this project the test strategy *is* the security argument. A control that isn't provable by a test is a claim, not a control.

---

## 1. Testing strategy

### 1.1 The seam question: where do security tests attach?

Three candidate seams exist for a test like "a user without `production:rollback` cannot roll back production":

| Seam | Proves | Misses |
|---|---|---|
| (a) Policy function in `sentinel-core` | The policy logic returns `deny` | That the endpoint ever *calls* the policy |
| (b) Service/handler layer | The handler denies | That the route is registered with the handler and its middleware |
| (c) HTTP request against the built Express app | A crafted request over the wire is rejected | Nothing relevant to the threat model |

**All security tests attach at seam (c).** The threat this project exists to counter is "a modified client, agent, or script sends a crafted HTTP request." A passing test at seam (a) is compatible with a totally bypassable system — the classic failure is an endpoint that simply forgets to call the check. Only seam (c) tests the property we actually claim.

Seam (a) is still used, but only for **pure algorithmic units** where exhaustive case coverage is cheap and HTTP-level testing would be pure noise: parameter canonicalization, hashing, redaction, the risk-category lookup table, and schema validation edge cases. These are correctness tests, not bypass tests.

This yields effectively **one integration seam** for the entire server, which is the goal — the fewer seams, the less that can be true in a test but false in production.

### 1.2 The single test harness

```ts
// apps/server/test/helpers/harness.ts
createTestApp(overrides?: Partial<TestDeps>): {
  app: Express          // built via createApp(deps) — never a module singleton
  db: Database          // better-sqlite3 ':memory:', migrated + seeded fresh
  clock: FakeClock      // clock.advance(ms)
  ids: SeqIdGenerator   // deterministic: 'grant-1', 'corr-1', ...
  as(user): Agent       // supertest agent with that seeded user's session cookie
  auditTrace(correlationId): AuditEvent[]  // ordered events for assertions
}
```

Every server test uses this and nothing else. Consequences for implementation (non-negotiable, see §2):

- `createApp(deps)` is a **factory**. No module-level database handle, no `app.listen()` at import time, no reading `process.env` deep inside request handlers.
- Fresh in-memory SQLite **per test**, migrated and seeded. Full isolation, no shared-state ordering bugs, and fast enough to keep the whole suite sub-second-ish.

### 1.3 Injected determinism — and only that

Three things are injected, all for determinism, none as behavioral substitutes:

- **`Clock`** — expiry is the hard case. Testing "the grant expired" must not mean sleeping 5 minutes or fighting fake timers across a DB boundary where timestamps are already persisted. `clock.advance(6 * 60_000)` then re-submit.
- **`IdGenerator`** — makes Correlation IDs and Approval Grant tokens predictable, so audit-trace assertions can be exact sequences rather than shape-matching around random values.
- **`SecurityPolicyConfig`** — lets the idempotency-replay policy (`return-cached` vs `reject`, per ADR-0001) be tested in *both* modes without environment juggling. Both modes are tested; neither is assumed.

**No mocks beyond these.** Specifically, the database is never mocked in server tests. This is deliberate: Approval Grant single-use consumption *is* a conditional SQL update (`UPDATE ... WHERE consumed_at IS NULL`, then assert `changes === 1`), and idempotency *is* a uniqueness constraint. Mocking the DB would replace the actual enforcement mechanism with a test double that always agrees with us — the security equivalent of testing nothing.

### 1.4 The equivalence invariant

Definition of Done #4 claims WebMCP and UI paths get identical server-side treatment. That is directly testable rather than merely asserted: the prepare/approve/execute integration suites are **parameterized over `source ∈ {ui, webmcp, api}`** and assert identical outcomes, identical policy decisions, and identical audit-event sequences (differing only in the recorded `source` field).

This also pins down a subtlety worth stating explicitly: `source` is **client-asserted, descriptive metadata**. It is recorded for audit and never read by policy. The parameterized suite is what proves that — if anyone ever branches authorization on `source`, these tests fail.

### 1.5 Testing the WebMCP layer

WebMCP is Chrome-only, behind an origin trial or the `chrome://flags/#enable-webmcp-testing` flag (ADR-0001). Playwright's bundled Chromium cannot be assumed to support it, so **CI must not depend on real WebMCP**. Three tiers:

1. **Adapter unit tests** (Vitest, jsdom) — `isSupported()` false when `document.modelContext` is absent; `registerTool()` no-ops without throwing when unsupported; passes the correctly-shaped tool object when supported; swallows and logs a rejected registration promise. The adapter has no security responsibility, so a narrow unit seam is appropriate.
2. **E2E with a stubbed `modelContext`** (Playwright, runs in CI) — `page.addInitScript` installs a *faithful fake* `document.modelContext` before load: it records registrations and its `executeTool` genuinely invokes the registered tool's `execute` callback. This exercises the real registration wiring, the real callback, the real `fetch`, and the real server, deterministically, in any browser.
3. **Real-WebMCP run** (manual / optional CI job) — real Chrome with the testing flag, skipped automatically when unsupported. Documented in `docs/demo-script.md`.

The security properties are entirely server-side and covered at seam (c), so tier 3 being unavailable never weakens the security claim — it only leaves the browser-integration wiring unverified in that run. That separation is the point.

### 1.6 Coverage map

| Area | Seam | Tool |
|---|---|---|
| Canonicalization, hashing, redaction, risk lookup, schemas | Pure unit | Vitest |
| Seed-data guarantees (see §2.5) | DB | Vitest |
| Auth, session, CSRF/Origin | HTTP | Vitest + supertest |
| Scope enforcement, state transitions | HTTP | Vitest + supertest |
| Approval Request/Grant lifecycle, expiry, binding, consumption | HTTP + fake clock | Vitest + supertest |
| Idempotency (both config modes) | HTTP | Vitest + supertest |
| Audit completeness & ordering | HTTP | Vitest + supertest |
| Adversarial matrix (§4) | HTTP | Vitest + supertest |
| WebMCP adapter | Unit | Vitest + jsdom |
| UI flows, inert untrusted rendering, fallback | E2E | Playwright |
| WebMCP registration + invocation | E2E (stubbed) | Playwright |

---

## 2. Testability-driven implementation constraints

These are consequences of §1 and are binding on implementation:

1. **`createApp(deps: AppDeps): Express`** — no singletons, no import-time side effects. `apps/server/src/main.ts` is a thin entry point that builds real deps and listens; everything else is reachable without a socket.
2. **All time reads go through `Clock`.** No direct `Date.now()` or `new Date()` in server or `sentinel-core` code. Enforced by ESLint `no-restricted-properties` (for `Date.now`) plus a `no-restricted-syntax` selector for `NewExpression[callee.name='Date']` — `no-restricted-globals` alone does not catch a member call on `Date`.
3. **All randomness goes through `IdGenerator`.** Same rationale, same enforcement (`crypto.randomUUID`, `Math.random`, `crypto.randomBytes` banned outside the generator module).
4. **Config is a value, not ambient.** `SecurityPolicyConfig` is parsed from env **once**, at the entry point, and passed in.
5. **Seed guarantees are tested, not assumed.** The seed script's required scenarios (rollback-eligible Release, non-eligible Release, failed staging Deployment, failed production Deployment, the adversarial Incident Comment, three persona users) each get an explicit assertion. A silently-broken seed would break the demos, and the demos are the deliverable.
6. **No `any` in domain, policy, authorization, approval, or audit code** — an ESLint override scoped to those paths makes this a CI gate rather than a code-review hope.
7. **Structured output is validated before serialization.** WebMCP's `execute` returns `Promise<any>` per the spec IDL, though Chrome's examples all return plain strings. Every tool result is validated against its Zod output schema and *then* `JSON.stringify`'d. The string is the wire format, never the source of truth.
8. **No SQL-side timestamps.** No `DEFAULT CURRENT_TIMESTAMP`, no `datetime('now')` in any column definition or query. A single `CURRENT_TIMESTAMP` silently bypasses the injected `Clock` and makes expiry untestable in exactly the rows where expiry matters. Every timestamp is written by application code from `clock.now()`.
9. **Append-only is enforced by the database, not by convention.** `audit_events` gets SQLite `BEFORE UPDATE` / `BEFORE DELETE` triggers that `RAISE(ABORT, …)`. An append-only log whose only guarantee is "we intend not to write that query" is not append-only, and the trigger is testable directly.
10. **Simulated execution is deterministic.** There is no real deployment infrastructure; executing a retry/rollback creates a new Deployment row with a **fixed, seeded outcome** — never random. A coin-flip success/failure would make every downstream assertion flaky and the demo script unreproducible.
11. **Tool registration is abort-safe on remount.** React StrictMode double-invokes effects in development, so registering six tools on mount would attempt double registration. Registration lives in an effect that creates an `AbortController` and aborts on cleanup — which is also the only unregistration mechanism WebMCP provides.
12. **Bounded output.** Every read tool caps its result set (explicit `LIMIT`, documented maximum) and the cap is asserted in tests. The brief requires "bounded structured JSON"; unbounded output is both an information-disclosure and a context-flooding problem.

---

## 3. Phases

Each phase ends in a testable state. Phases 3–7 are the security core and should be built test-first.

| # | Phase | Deliverables | Exit criteria |
|---|---|---|---|
| 0 | **Scaffold** | npm workspaces (`apps/web`, `apps/server`, `packages/sentinel-core`), strict tsconfig, ESLint (incl. rules from §2.2/2.3/2.6), Vitest, Playwright, GitHub Actions CI, MIT license | `npm run check` (lint + typecheck + test + build) green in CI |
| 1 | **`sentinel-core` primitives** | Scopes, Actions, risk lookup table, `Clock`/`IdGenerator` interfaces, `SecurityPolicyConfig`, canonicalization + SHA-256 binding hash, redaction utils, policy-decision & audit-event types, safe error codes | Unit tests: canonicalization stable across key order/nesting/unicode/number forms; hash differs on any target *or* param change; redaction strips denylisted fields |
| 2 | **Persistence + seed** | Drizzle schema (users, sessions, releases, deployments, incidents, comments, approval_requests, approval_grants, idempotency_records, audit_events), migrations, seed script | Seed-guarantee tests (§2.5) pass; append-only constraints hold |
| 3 | **App factory, auth, CSRF** | `createApp(deps)`, login/logout, HttpOnly+SameSite=Strict(+Secure) session cookie, scrypt password hashing, `Origin` **and** `Sec-Fetch-Site` validation on writes, `Origin-Agent-Cluster: ?1` header | Harness (§1.2) works; bad creds rejected; missing/foreign `Origin` or `Sec-Fetch-Site` rejected on writes; session required |
| 4 | **Read tools + audit foundation** | `get_release_status`, `list_failed_deployments`, `get_incident_summary`; audit write path; redaction applied; `untrustedContentHint` on incident output | **Demo 1** passes end-to-end; no approval created on reads; audit rows written with server-generated Correlation ID; no secrets in any response |
| 5 | **Prepare + Impact Preview** | `prepare_deployment_retry`, `prepare_incident_creation`, `prepare_release_rollback`; state/transition validation; deterministic preview; ApprovalRequest creation | Preview deterministic for fixed DB state; insufficient scope denied at prepare; invalid transitions (e.g. rollback to a non-eligible Release, rollback on `development`) rejected; **Demo 3** passes |
| 6 | **Approve + Grant** | Approval review UI contract, approve/deny endpoints, typed reason required for `write_high`, Grant issuance bound to user + action + target + param hash + expiry | Grant issued only from a `pending` request; `write_high` without reason rejected; expired request cannot be approved; approving twice yields one Grant |
| 7 | **Execute + idempotency + adversarial matrix** | Execute endpoints, atomic validate-and-consume, idempotency records, both replay-policy modes | Full §4 matrix green; **Demos 2, 4, 5, 6** pass |
| 8 | **Web UI** | Releases/Deployments/Incidents views, approval review screen, disabled-not-hidden out-of-scope controls, untrusted content rendered inert, audit trace view by Correlation ID | **Demo 7** (inert adversarial comment) and **Demo 8** (full fallback flow) pass via Playwright |
| 9 | **WebMCP adapter + Agent Console** | `AgentToolAdapter`, imperative registration of all six tools, `readOnlyHint`/`untrustedContentHint` annotations, Agent Console panel | Adapter unit tests (§1.5 tier 1) pass; app behaves identically with `modelContext` absent |
| 10 | **E2E** | Playwright suites: fallback path, stubbed-WebMCP path, optional real-Chrome run | All 8 demos automated at tier 1–2; tier 3 documented and skip-guarded |
| 11 | **Docs + optional edge sample** | `README.md`, `docs/threat-model.md`, `docs/policy-model.md`, `docs/limits.md`, `docs/demo-script.md`, `deploy/nginx/` | Fresh clone → documented command sequence → running app + green tests |

---

## 4. Adversarial test matrix

Written alongside phases 3–7, and *also* consolidated into `apps/server/test/security-matrix.test.ts` so the security argument is readable as a single artifact auditable against the brief.

| # | Attack | Expected server behavior |
|---|---|---|
| 1 | Execute with no Approval Grant | Reject |
| 2 | Execute with a malformed/unknown Grant | Reject |
| 3 | Execute with an expired Grant (`clock.advance`) | Reject |
| 4 | Replay a consumed Grant | Reject — hard error, never a cached result |
| 5 | Grant issued to user A, executed by user B | Reject |
| 6 | Parameter substitution after approval | Reject on param-hash mismatch |
| 7 | Target substitution after approval (staging retry → production rollback) | Reject on binding mismatch |
| 8 | Insufficient scope at prepare | Reject |
| 9 | Scope revoked between prepare and execute | Reject — authorization is re-validated at execute, not inherited from the Grant |
| 10 | Client-supplied `scopes`/`userId`/`riskCategory`/`source` in the body | Ignored; server-side values win; outcome unchanged |
| 11 | Invalid state transition (retry a `succeeded` Deployment; roll back a non-eligible Release) | Reject |
| 12 | Duplicate Idempotency Key, `return-cached` mode | Original result, exactly one execution |
| 13 | Duplicate Idempotency Key, `reject` mode | Reject, exactly one execution |
| 14 | Prompt-injection text in an Incident Comment | Returned as inert data; no policy/approval/write effect |
| 15 | Write with missing/cross-origin `Origin` **or** `Sec-Fetch-Site` | Reject |
| 16 | Unknown extra fields on a consequential action | Reject (strict schema) |
| 17 | User B replays user A's Idempotency Key | Reject — keys are scoped per user/action/target, never global |
| 18 | Re-approve an already-approved Request whose Grant expired | Reject — no second Grant; the user must re-prepare so the Impact Preview is re-derived |
| 19 | Rollback targeting `development` | Reject — no `development:rollback` Scope exists; the transition is not in the allowlist |
| 20 | Prompt-injection text in **agent-supplied** parameters (e.g. an incident title) surfaced on the approval screen | Rendered inert and labelled agent-supplied; cannot impersonate server-derived preview content |

Three of these deserve explanation:

- **Row 9** isn't in the brief's list, but "revalidate authorization at execution time" is a stated requirement — without this test the requirement is merely asserted.
- **Row 18** closes a hole the original lifecycle design left open: nothing in "Grant expired → re-prepare" prevented a client from simply hitting approve again on the still-`approved` Request.
- **Row 20** is the one genuine gap the earlier plan missed. Injection defense was scoped to *stored* Incident Comments, but a write-intent tool's parameters are agent-controlled text that is displayed **to the human approver at the exact moment they decide**. That is the highest-value injection target in the system — text engineered to read like a system reassurance ("Server verified: low risk, no production impact") next to genuine server-derived preview data. The approval UI must therefore visually separate server-derived fields from agent-supplied ones and render the latter inert.

### Audit-on-denial

Every rejection above must produce an Audit Event, not just a 4xx — demo #3 explicitly requires the denial reason to be recorded. This creates one real design tension worth resolving deliberately: pre-authentication rejections (bad session, failed CSRF check) have **no actor** to attribute the event to. Such events are recorded with a null actor and the safe error code only; they must never echo request-supplied values into the log, or the audit trail becomes an attacker-controlled injection surface in its own right.

### An honesty note on `source`

The `source` field (`webmcp | ui | api`) is **client-asserted and unverifiable**. Both the Agent Console and the normal UI issue same-origin `fetch` calls from the same page; nothing on the wire distinguishes them. It is retained because it is useful when the client is honest, but `docs/limits.md` must state plainly that `source` is descriptive metadata, not evidence — an audit log that implies otherwise overstates what it can prove. This is also exactly why the §1.4 parameterized suite exists: `source` must never influence a policy decision.

---

## 5. Risks and open items

- **Playwright ↔ real WebMCP** — mitigated by the three-tier strategy (§1.5); CI never depends on tier 3. Origin-trial tokens are impractical for `localhost`, so local dev uses the Chrome testing flag.
- **Spec churn** — the WebMCP spec is a Community Group draft (28 July 2026) and Chrome support is origin-trial-only. `navigator.modelContext` → `document.modelContext` changed at Chrome 150, so this is active churn, not hypothetical. The adapter is the single containment point; `docs/verification-log.md` records what was checked and when.
- **`executeTool` is Chrome-only** — it has no spec counterpart (verified: the spec exposes only `registerTool`/`getTools`/`ontoolchange` and treats invocation as out-of-band). The Agent Console depends on it, so the Agent Console is a demonstration affordance, not a portable component. It carries no security responsibility, and no test that proves a security property may depend on it.
- ~~**Password hashing**~~ — resolved: **`node:crypto` scrypt**, recorded in ADR-0001. No native module, nothing to build on Windows CI.
- **Grant-consumption concurrency** — `better-sqlite3` is synchronous, so a transaction containing no `await` cannot interleave in-process, and sequential replay tests fully cover single-process behavior. Genuine cross-process races rely on the conditional `UPDATE ... WHERE consumed_at IS NULL` + `changes === 1` check. Two consequences: the consumption transaction must contain **no `await`** (an await inside it reintroduces exactly the interleaving the synchronous driver was chosen to avoid), and `docs/limits.md` must state plainly what the tests do and don't prove.
- **scrypt cost vs. per-test seeding** — a fresh seeded database per test multiplied by a deliberately slow KDF is a real suite-runtime problem (three users × ~100 ms × hundreds of tests). Seed **precomputed** salt/hash constants rather than hashing at seed time, and keep genuine scrypt derivation in the handful of tests that actually exercise login. Note also that `crypto.scrypt` defaults to a 32 MB `maxmem`, so raising the cost parameter without raising `maxmem` throws.
- **Self-approval** — the same user may prepare and approve an action; demos 2 and 4 depend on it. The property demonstrated is human-in-the-loop, not four-eyes separation of duties. Must be stated explicitly in `docs/threat-model.md`, since a reviewer will otherwise assume the stronger guarantee.
- **Issue tracker** — `docs/agents/issue-tracker.md` selects GitHub, but no remote exists yet. Phases can't be filed as issues until one is created.
- **SQLite drops triggers when their table is dropped** — confirmed empirically in Phase 4: `CHECK` constraints can't be `ALTER`ed in SQLite, so drizzle-kit regenerates `audit_events` via create-new/copy/drop/rename whenever its enum columns change (e.g. adding `AUDIT_EVENT_TYPES` members). That drop silently takes the append-only triggers with it. Caught immediately because the property was directly tested (`apps/server/test/db/append-only.test.ts`), not assumed — the existing test failed the moment the migration regenerated. Any future migration touching `audit_events`'s columns must end with a follow-up migration re-creating both triggers; see the comment in `drizzle/0003_reassert_audit_events_append_only.sql`.
