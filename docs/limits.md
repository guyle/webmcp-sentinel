# Limits — WebMCP Sentinel

Known limitations and explicit non-goals, for a reader deciding whether this reference implementation applies to their own use case. Pulled from `docs/adr/0001-architecture.md`'s Consequences section and `docs/implementation-plan.md` §5 ("Risks and open items") — this document's job is to make those scattered notes into one coherent list, not to introduce new claims. See `docs/threat-model.md` for the corresponding security analysis and `docs/policy-model.md` for the exact enforced rules.

## Authorization and approval model

**Self-approval is permitted, by design — human-in-the-loop, not four-eyes.** The same authenticated user may `prepare` an action and then `approve` it; demos 2 and 4 in `docs/brief.md` depend on this. The property this system demonstrates is that an agent cannot act without *some* human consent, not that two independent humans must agree (separation of duties). If your use case requires the latter — e.g. regulatory requirements for dual control on high-risk changes — this system does not provide it and would need a distinct second-approver requirement added.

**Grant-consumption atomicity is proven for single-process, synchronous execution only.** `better-sqlite3` is synchronous and the consuming transaction contains no `await`, which is what the test suite's sequential-replay assertions actually exercise. The real single-use guarantee — the conditional `UPDATE approval_grants SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL` plus a `changes === 1` check — is correct SQL and would hold under genuine cross-process contention too, but this has not been exercised under concurrent execution across multiple processes or a multi-writer deployment. A production deployment scaling `apps/server` horizontally against a shared database should treat this as unverified, not merely "probably fine because the SQL looks right."

**Authorization is re-validated at execute time, not inherited from the Grant.** This is a strength, not a limitation, but it has one consequence worth naming: a user whose scope is revoked between prepare and approve, or between approve and execute, will have an in-flight Approval Request or Grant that fails at the next step it touches, with no notification beyond the eventual rejection. There is no proactive invalidation of outstanding Requests/Grants when a scope is revoked.

## `source` field

**The `source` field (`ui | webmcp | api`) recorded on audit events is client-asserted and unverifiable.** Both the Agent Console and the normal UI issue same-origin `fetch` calls from the same page; nothing on the wire distinguishes them, and a modified client can set the `X-Request-Source` header to any value. It is retained because it is a useful signal when the client is honest, and it is provably never used for any policy decision (the `source ∈ {ui, webmcp, api}` parameterized integration suite, `docs/implementation-plan.md` §1.4, asserts identical outcomes regardless of declared source). Do not build downstream tooling — alerting, compliance reporting, forensics — that treats `source` as ground truth about where a request originated.

## WebMCP platform stability

**The WebMCP spec is an actively-churning Community Group draft, not a W3C Standard.** Verified 2026-08-07 against the Draft Community Group Report published 28 July 2026 (`docs/verification-log.md`). Concrete evidence of churn, not a hypothetical: `navigator.modelContext` was renamed to `document.modelContext` as recently as Chrome 150, with Chrome's own docs marking the old entry point deprecated. Anything built against the current API surface should expect further breaking changes before (if ever) this reaches standards-track status.

**`executeTool()` is a Chrome-only extension with no spec counterpart.** The spec exposes only `registerTool`, `getTools`, and `ontoolchange`; it describes tool invocation as happening out-of-band, performed by the user agent's own browser agent, with no script-visible invoke API at all. Chrome's `document.modelContext.executeTool(tool, inputJson, options?)` is an implementation-specific addition. Consequences:
- The **Agent Console** (the in-app panel used to drive tool calls for demos and E2E tests) depends entirely on `executeTool` and is therefore a non-portable demonstration affordance, not a part of the design that generalizes to other browsers or to a future spec-compliant invocation mechanism.
- If Chrome drops or changes `executeTool`, the Agent Console breaks and nothing else does. It carries no security responsibility — it is just one more untrusted caller of the same HTTP endpoints the standard UI uses — and no test that proves a security property depends on it (`docs/implementation-plan.md` §1.5: all such tests run at the HTTP seam, tier 3 real-Chrome WebMCP runs are optional/manual and skip-guarded).
- The WebMCP adapter module and the Agent Console are the *only* two places in the codebase allowed to reference `modelContext`; this is enforced as a code-organization discipline, not a runtime check, so it is a convention to verify on review, not a guarantee the repository enforces mechanically.

**WebMCP's own tool metadata (`readOnlyHint`, `untrustedContentHint`) is advisory, not enforcement.** It shapes how a well-behaved agent *chooses* to behave (e.g. whether to prompt its user before calling a tool); it cannot express scopes, state machines, or approval bindings, and nothing stops a modified client from calling the underlying HTTP endpoint directly, bypassing WebMCP (and its metadata) entirely. Treat these annotations as UX hints for cooperative agents, never as a security control.

**No headless/browserless agent execution.** WebMCP requires an open browser tab or webview; this is a genuine platform constraint (confirmed against Chrome's docs), not a self-imposed scope limit, but it does mean this architecture has nothing to say about server-to-server or fully headless agent integrations.

**All six tools are registered for every authenticated session regardless of the signed-in user's permissions** (`docs/adr/0001-architecture.md` Decision 1). This is intentional — deciding which tools *exist* based on client-known permissions would itself be a client-side authorization decision — but it means every write-intent tool's `execute` callback must assume it may be invoked by a user who will be denied server-side. "Attempt and get denied" is a first-class path through this system, not an edge case, and any integration consuming this pattern should expect the same.

## Data and persistence

**Deployment history is unbounded and append-only, with no retention story.** Retries and rollbacks always create a new Deployment row rather than mutating an existing one (`CONTEXT.md`); an environment's "active deployment" is derived by querying, not stored. This is deliberate — it removes an entire class of denormalization bugs — but it means the `deployments` table grows without bound for the lifetime of the system. A production deployment would need an archival/retention policy this project does not address.

**The append-only guarantee on `audit_events` is enforced by SQLite `BEFORE UPDATE`/`BEFORE DELETE` triggers, and those triggers have been observed to silently disappear during schema migration.** SQLite cannot `ALTER` a `CHECK` constraint, so `drizzle-kit` regenerates the `audit_events` table via create-new/copy/drop/rename whenever an enum column on it changes (e.g. adding a new `AUDIT_EVENT_TYPES` member) — and that regeneration drops the append-only triggers along with the old table. This was caught in development because the property was directly tested, not assumed correct; any future migration touching `audit_events`'s columns must end with a follow-up migration re-creating both triggers (see the comment in `drizzle/0003_reassert_audit_events_append_only.sql`). Anyone extending this schema should treat "append-only still holds" as something to re-verify after every migration touching that table, not a standing guarantee.

## Cryptographic and credential handling

**scrypt cost parameters are tuned for test-suite runtime, not independently re-derived for a production threat model.** Per-test seeded databases combined with a deliberately slow KDF would make the test suite prohibitively slow, so seed data uses **precomputed** salt/hash constants rather than hashing at seed time; genuine scrypt derivation is exercised only in the handful of tests that actually cover login. `node:crypto`'s scrypt defaults to a 32 MB `maxmem`, so raising the cost parameter without also raising `maxmem` throws — a real operational tripwire for anyone tuning this for a stronger production posture. Choosing production-appropriate scrypt cost parameters is left to the deployer.

**Idempotency replay policy is a deploy-time choice with materially different behavior in each mode.** `return-cached` vs. `reject` (`docs/policy-model.md` §5) are both fully supported and tested, but they are not interchangeable in what a client should expect on retry, and this project does not recommend one over the other — it is a policy decision for the deploying application, not a technical default to accept unreflectively.

## Testing coverage

**CI never depends on real WebMCP support.** Playwright's bundled Chromium cannot be assumed to support the origin-trial-gated API, so the three-tier testing strategy (`docs/implementation-plan.md` §1.5) keeps real-Chrome WebMCP runs manual/optional and skip-guarded. Every security property is proven at the HTTP seam and is therefore unaffected by this, but the actual browser-integration wiring (real `document.modelContext`, real tool registration in a real Chrome instance) is verified only by tier 3, which does not run automatically.

## Explicit non-goals (from `docs/brief.md`)

This project does not claim to be, or provide:
- A general autonomous-agent framework.
- An MCP server, MCP transport, or MCP OAuth implementation.
- A mechanism for adding WebMCP support to arbitrary third-party websites via HTML/JavaScript injection.
- A claim of production compliance, complete prompt-injection prevention, or final WebMCP-spec compatibility.
- Headless/browserless agent execution.
- A generic reverse proxy that understands domain-level authorization. The optional `deploy/nginx/` example may demonstrate TLS termination placeholders, request-size limits, rate limiting, correlation-ID propagation, structured access logs, and coarse route allowlisting — but it must not, and does not, claim to derive domain-level permissions, replace application authorization, add secure WebMCP support to arbitrary third-party applications, or make approval or business-state decisions. It is optional infrastructure, not a required runtime component.

This is a reference implementation demonstrating a set of enforceable, tested server-side controls — not a hardened, production-audited system, and not evidence that prompt injection or agent misbehavior is impossible to weaponize against a human reviewer who is, ultimately, still a human.
