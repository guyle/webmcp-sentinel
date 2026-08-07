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
2. **All time reads go through `Clock`.** No direct `Date.now()` in server or `sentinel-core` code. Enforced by an ESLint `no-restricted-globals`/`no-restricted-syntax` rule so it can't creep back in.
3. **All randomness goes through `IdGenerator`.** Same rationale, same enforcement.
4. **Config is a value, not ambient.** `SecurityPolicyConfig` is parsed from env **once**, at the entry point, and passed in.
5. **Seed guarantees are tested, not assumed.** The seed script's required scenarios (rollback-eligible Release, non-eligible Release, failed staging Deployment, failed production Deployment, the adversarial Incident Comment, three persona users) each get an explicit assertion. A silently-broken seed would break the demos, and the demos are the deliverable.
6. **No `any` in domain, policy, authorization, approval, or audit code** — an ESLint override scoped to those paths makes this a CI gate rather than a code-review hope.
7. **Structured output is validated before serialization.** WebMCP's `execute` returns `Promise<string>`, so every tool result is validated against its Zod output schema and *then* `JSON.stringify`'d. The string is the wire format, never the source of truth.

---

## 3. Phases

Each phase ends in a testable state. Phases 3–7 are the security core and should be built test-first.

| # | Phase | Deliverables | Exit criteria |
|---|---|---|---|
| 0 | **Scaffold** | npm workspaces (`apps/web`, `apps/server`, `packages/sentinel-core`), strict tsconfig, ESLint (incl. rules from §2.2/2.3/2.6), Vitest, Playwright, GitHub Actions CI, MIT license | `npm run check` (lint + typecheck + test + build) green in CI |
| 1 | **`sentinel-core` primitives** | Scopes, Actions, risk lookup table, `Clock`/`IdGenerator` interfaces, `SecurityPolicyConfig`, canonicalization + SHA-256 binding hash, redaction utils, policy-decision & audit-event types, safe error codes | Unit tests: canonicalization stable across key order/nesting/unicode/number forms; hash differs on any target *or* param change; redaction strips denylisted fields |
| 2 | **Persistence + seed** | Drizzle schema (users, sessions, releases, deployments, incidents, comments, approval_requests, approval_grants, idempotency_records, audit_events), migrations, seed script | Seed-guarantee tests (§2.5) pass; append-only constraints hold |
| 3 | **App factory, auth, CSRF** | `createApp(deps)`, login/logout, HttpOnly+SameSite(+Secure) session cookie, scrypt password hashing, Origin validation on writes | Harness (§1.2) works; bad creds rejected; missing/foreign Origin rejected on writes; session required |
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
| 15 | Write with missing/cross-origin `Origin` header | Reject |
| 16 | Unknown extra fields on a consequential action | Reject (strict schema) |

Row 9 is worth flagging: it's not in the brief's list, but "revalidate authorization at execution time" is a stated requirement, and without this test that requirement is unverified.

---

## 5. Risks and open items

- **Playwright ↔ real WebMCP** — mitigated by the three-tier strategy (§1.5); CI never depends on tier 3. Origin-trial tokens are impractical for `localhost`, so local dev uses the Chrome testing flag.
- **Spec churn** — the WebMCP spec is a Community Group draft (28 July 2026) and Chrome support is origin-trial-only. The adapter is the single containment point; ADR-0001 records the verification date so drift is detectable.
- **Password hashing** — ADR-0001 said bcrypt; recommend **`node:crypto` scrypt** instead. Same property (real hashed credentials, no plaintext), but avoids a native-module dependency that complicates CI on Windows. This is an implementation detail, not a change to the "real authentication" decision.
- **Grant-consumption concurrency** — `better-sqlite3` is synchronous, so no in-process interleaving is possible and sequential replay tests fully cover single-process behavior. Genuine cross-process races rely on the conditional `UPDATE ... WHERE consumed_at IS NULL` + `changes === 1` check. Worth stating plainly in `docs/limits.md` rather than implying the tests prove more than they do.
- **Issue tracker** — `docs/agents/issue-tracker.md` selects GitHub, but no remote exists yet. Phases can't be filed as issues until one is created.
