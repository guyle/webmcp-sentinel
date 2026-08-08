# Threat Model — WebMCP Sentinel

Vocabulary follows `CONTEXT.md`. Architecture facts and trust-boundary definitions follow `docs/adr/0001-architecture.md`. Every mitigation claim below is grounded in a specific row of the adversarial test matrix in `docs/implementation-plan.md` §4 (cited as "matrix row N") and/or a specific server code path — this document does not assert anything beyond what is implemented and tested at seam (c): a crafted HTTP request against the built Express app (`docs/implementation-plan.md` §1.1).

## Core premise

AI agents are untrusted planners, not trusted executors. Tool descriptions, tool arguments, page content, model output, and tool output are untrusted inputs. Browser JavaScript — including the WebMCP adapter and the Agent Console — is not an authorization boundary. `apps/server` is the sole enforcement point for authentication, authorization, approval, state validation, idempotency, and write execution, regardless of whether a request arrived via WebMCP, the standard UI, or a raw API call.

## Assets to protect

- **Environment state**: which Release is active in `development`/`staging`/`production`, and the Deployment history that establishes it.
- **Release/Deployment/Incident records**: correctness and integrity of what the system claims happened.
- **Approval Requests and Approval Grants**: must not be forgeable, stealable, replayable, or redirectable to a different action/target than a human actually approved.
- **Scopes**: the mapping of authenticated users to `release:read`, `deployment:retry`, `incident:create`, `staging:rollback`, `production:rollback`.
- **Audit Events**: an append-only evidentiary trail; integrity of the log itself is an asset, not just the events it describes.
- **Authentication material**: session cookies, scrypt password hashes — never exposed in any response or audit record (`packages/sentinel-core/src/redaction/redact.ts` denylist: `password`, `passwordhash`, `sessiontoken`, `session`, `cookie`, `secret`, `token`, `apikey`, `authorization`).
- **Production-rollback capability specifically**: the highest-consequence action in the domain (`write_high`), gated on a scope (`production:rollback`) held by exactly one seeded persona.

## Threat actors

1. **A malicious or manipulated AI agent** — the actor the entire architecture is built around. Can call any of the six registered tools, with any arguments, via WebMCP or the Agent Console (`docs/adr/0001-architecture.md` Decision 1: the full tool set is registered regardless of the signed-in user's permissions, so this actor can always *attempt* every action).
2. **An authenticated user acting outside their own scopes** — e.g. a Developer (`release:read` only) attempting a deployment retry or rollback.
3. **A user with a legitimate but narrower scope than the target environment requires** — e.g. a Release Manager (`staging:rollback`) attempting a production rollback.
4. **An attacker controlling or modifying the client** — a hand-crafted HTTP request, a modified `fetch` call, a replayed request captured from the network. This actor is assumed capable of sending arbitrary bodies, headers, and sequences of calls; it is not assumed to be limited to what the UI or Agent Console would ever construct.
5. **A cross-site attacker** attempting CSRF against an authenticated session from a different origin.
6. **A browser extension with host permissions** — explicitly named in `docs/adr/0001-architecture.md`: it "can manipulate the page by running custom JavaScript, even without WebMCP." Not mitigated by anything in the browser layer; mitigated only by the server never trusting browser-originated claims.
7. **A source of adversarial natural-language content** — an Incident Comment author, or an agent constructing tool parameters — attempting to influence a human approver's decision or to get untrusted text treated as an instruction.
8. **A user who prepares and then approves their own action** — not modeled as a hostile actor; see Residual risks. Included here only to be explicit that this actor exists and is *permitted*, not overlooked.

Not modeled as adversaries, but also not trusted: the WebMCP platform itself, and the optional NGINX/edge example — both are architecture components, not authorities (see Trust boundaries).

## Trust boundaries

From `docs/adr/0001-architecture.md`:

- **Browser (untrusted)**: all React code, the WebMCP adapter, the Agent Console, tool `execute` callbacks. Can call any registered tool with any arguments; can be modified by extensions or dev tools. Never trusted for identity, scope, risk category, resource state, approval state, or target resource.
- **Network boundary**: HTTPS, HttpOnly + Secure + SameSite session cookie, and both `Origin` and `Sec-Fetch-Site` validation on every write endpoint (`apps/server/src/http/csrf.ts`). `Sec-Fetch-Site` is a forbidden header name — script cannot set or forge it — so it is the stronger of the two checks; both are required, neither alone is trusted.
- **Server (trusted, sole enforcement point)**: `apps/server`, using `sentinel-core`'s policy logic. The only place a "yes, allowed" decision is made.
- **`sentinel-core` is not a trust boundary by location.** It is a library imported by both `apps/web` (schemas only, for local form validation and typing) and `apps/server` (schemas *and* policy logic — the only place its policy decisions are enforced). `apps/web` calling into `sentinel-core`'s validation does not make that validation authoritative.

## Entry points

Every entry point below converges on the same `apps/server` Express routes, authenticated by the same session middleware and validated by the same `sentinel-core` schemas:

- **WebMCP tool `execute` callbacks** — real WebMCP (Chrome only, origin-trial/flag-gated) or the Agent Console's `executeTool()` (Chrome-only, no spec counterpart).
- **Standard UI** — buttons/forms performing the same authenticated `fetch` calls.
- **Direct HTTP/API calls** — a raw client bypassing both the UI and WebMCP entirely.
- **`GET /release-status`, `/failed-deployments`, `/incident-summary`** — read tools (`apps/server/src/routes/tools.ts`).
- **`POST /*/prepare`** — the three write-intent prepare endpoints (`apps/server/src/routes/write-tools.ts`).
- **`GET /approval-requests/:id`, `POST /:id/approve`, `POST /:id/deny`** — the approval-review flow (`apps/server/src/routes/approvals.ts`).
- **`POST /*/execute`** — the three final-write endpoints, the only place a state-mutating write actually happens.
- **`GET /api/releases`, `GET /api/audit`, `GET /api/audit/recent`** — read-only UI-support endpoints (`apps/server/src/routes/ui-support.ts`). Not among the six tools and never registered with WebMCP, but they are real authenticated entry points and are gated on `release:read` like any other read. `/api/audit/recent` returns per-correlation summaries only and is bounded on both the number of traces returned and the number of rows scanned to build them.
- **Login** — establishes the session; the sole point at which actor identity is determined (never client-asserted afterward).

Note that `GET /approval-requests/:id` returns the request's `parameterHash`. This is deliberate — the review UI shows a reviewer what their approval binds to — and discloses nothing, because every input to that digest (`action`, `environment`, `targetId`, `parameters`) is already present in the same response, so any client could compute it independently. The server recomputes and compares it at execute time regardless of what a client believes it to be.

A request's `source` field (`ui | webmcp | api`) is recorded from an `X-Request-Source` header for audit only; it is client-asserted and never distinguishes one entry point from another for authorization purposes (matrix row 10; see Residual risks).

## Prompt injection and untrusted-content risks

- **Stored user-generated content**: Incident Comments (`CONTEXT.md`: "the canonical source of user-generated content in this project"). `get_incident_summary` sets `containsUntrustedContent: true` on its output and the WebMCP `untrustedContentHint` annotation; comments are rendered as inert text, never parsed as instructions (matrix row 14).
- **Agent-supplied tool parameters displayed to a human approver at decision time** (matrix row 20) — identified in `docs/implementation-plan.md` as "the highest-value injection target in the system": text engineered to read like a server-verified reassurance sitting next to genuine server-derived impact-preview data. The approval UI must visually separate server-derived preview fields from agent-supplied parameter values and render the latter inert. This is a UI presentation requirement layered on top of a control that already holds regardless: policy decisions (risk category, required scope, approval requirement) are derived only from the fixed `(action, environment)` lookup table (`packages/sentinel-core/src/domain/risk.ts`) and from scope membership — never from the content of any string field, so injected text cannot itself change what the server decides even if the human is momentarily misled by it.
- **General principle enforced architecturally, not by filtering**: the server never parses tool arguments, tool output, or stored text as instructions for policy decisions. There is no natural-language interpretation anywhere in the authorization, approval, or execution path — the risk-category table, scope checks, and grant-binding hash comparison are the entire decision surface, and none of them accept free text as input to a decision.

## Client tampering

- **Client-supplied `scopes`, `userId`, `riskCategory`, `source` in the request body are ignored** — server-side values win, outcome unchanged (matrix row 10).
- **Parameter substitution after approval**: rejected on parameter-hash mismatch (matrix row 6).
- **Target substitution after approval** (e.g. approved staging retry redirected at execute time to a production rollback): rejected on binding-hash mismatch (matrix row 7).
- **Unknown extra fields on a consequential action**: rejected by strict Zod schemas — `.strict()` on approval bodies, and equivalent strict input schemas on prepare/execute bodies (matrix row 16).
- **CSRF / cross-origin write attempts**: rejected when `Origin` or `Sec-Fetch-Site` is missing or foreign (matrix row 15).
- **Direct write without any Approval Grant, or with a malformed/unknown grant ID**: rejected (matrix rows 1–2).

The mechanism underlying most of the above is the same one: `computeBindingHash` (`packages/sentinel-core/src/approval/binding-hash.ts`) is a SHA-256 hash over a recursively key-sorted canonical JSON encoding of `{action, environment, targetId, parameters}`. It is computed once at prepare time and stored on the Approval Grant, then recomputed at execute time from the request actually being executed; any divergence in any of those four fields fails the comparison. (This is a more precise statement than the ADR's shorthand "the canonicalized `{action, target, parameters}`" — the implementation includes `environment` as an explicit fourth field rather than folding it into "target"; not a contradiction, just more detail than the ADR's prose gives.)

## Replay and confused-deputy risks

- **Approval Grant replay**: a consumed grant is rejected outright on reuse — a hard error, never a cached result (matrix row 4). This is a fixed invariant, not configurable (see `docs/policy-model.md`).
- **Idempotency Key replay** is a *different* mechanism with a *different*, deploy-time-configurable guarantee: `return-cached` mode replays the original result for a legitimate retry (matrix row 12); `reject` mode hard-errors (matrix row 13). Either way, exactly one execution occurs. Do not conflate the two: idempotency exists to make *legitimate* client retries safe; Grant single-use exists to make a *stolen or replayed* approval unusable, and that guarantee never bends to config.
- **Cross-user Idempotency Key reuse**: rejected — keys are scoped per `(userId, action, targetId, idempotencyKey)`, never global (matrix row 17).
- **Re-approval of a stale Approval Request whose Grant already expired**: rejected — no second Grant is minted; the client must re-`prepare` so the Impact Preview is re-derived from current state rather than reusing a stale one (matrix row 18).
- **Confused deputy**: the classic pattern — an agent acting nominally "on behalf of" an authenticated user gets tricked into directing that user's authority at an action the user never intended — is closed by the same binding-hash mechanism as target/parameter substitution: the execute endpoint never treats "a valid session plus a tool call" as authorization. It requires a specific, human-approved Grant bound by hash to the exact `(action, environment, targetId, parameters)` tuple, so an agent cannot silently redirect an already-approved Grant onto a different consequential action, nor can it manufacture approval by calling a `prepare_*`/`execute_*` pair without a human ever seeing the request in between.
- **Grant issued to one user, executed by another**: rejected (matrix row 5).

## Authorization failures

- **Insufficient scope at prepare time**: rejected (matrix row 8).
- **Scope revoked between prepare and execute**: rejected — authorization is fully re-validated at execute time from the actor's current scopes, never inherited from the Grant or from the prepare-time decision (matrix row 9; also re-validated a second time inside the approve step itself in `apps/server/src/routes/approvals.ts`).
- **Rollback targeting `development`**: rejected with `ACTION_NOT_ALLOWED` (matrix row 19). This is deliberately distinct from a scope failure — `release_rollback` on `development` has no rule at all in the lookup table (`getActionRule` returns `null`), meaning the transition does not exist, rather than existing and being denied for lack of a `development:rollback` scope (no such scope exists). See `docs/policy-model.md` for the full table.
- **Invalid state transitions**: retrying a `succeeded` deployment, or rolling back to a release that is not eligible (no prior succeeded deployment on that environment, or already the active release) — rejected at both prepare and execute time, since eligibility can change between the two (matrix row 11).
- **Insufficient privileges at execute**, independent of scope re-check: covered by the same row 9/row 8 mechanism — there is no separate "execute-only" privilege check to bypass.
- **Audit-on-denial**: every rejection above produces an Audit Event, not merely an HTTP error status — this is itself a stated design requirement (demo #3 depends on the denial reason being recorded). Pre-authentication rejections (bad session, failed CSRF) have no authenticated actor to attribute the event to and are recorded with a null `actorId`; such events never echo request-supplied values, so the audit trail cannot itself become an attacker-controlled injection surface.

## Residual risks and explicit non-goals

These are stated plainly because a reviewer would otherwise reasonably assume a stronger guarantee than what is actually implemented.

- **Self-approval is permitted, by design.** The same authenticated user may `prepare` an action and then `approve` it — demos 2 and 4 (`docs/demo-script.md`) depend on this. The property demonstrated is **human-in-the-loop**, not **four-eyes / separation-of-duties**. The threat model this project addresses is *an agent acting without any human consent at all*, not *a malicious authorized insider whose own approval should not count*. A deployment that needs the latter property must add a distinct second-approver requirement; this system does not provide one.
- **The `source` field (`ui | webmcp | api`) is client-asserted and unverifiable metadata.** Both the Agent Console and the normal UI issue same-origin `fetch` calls from the same page; nothing on the wire distinguishes them. It is recorded for audit convenience and is never read by any policy decision — proven by the parameterized `source ∈ {ui, webmcp, api}` integration suite (`docs/implementation-plan.md` §1.4), which asserts identical outcomes regardless of the declared source. Do not treat a `source` value in the audit log as evidence of where a request actually originated.
- **Grant-consumption atomicity is proven for single-process, synchronous execution only.** `better-sqlite3` is synchronous and the consuming transaction contains no `await`, so within one server process there is no interleaving to race. The actual single-use guarantee is the conditional `UPDATE approval_grants SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL` plus checking `changes === 1` — which is correct SQL and would hold under genuine cross-process contention too — but this project's tests exercise sequential replay within one process, not concurrent execution across multiple processes or a multi-writer deployment. See `docs/limits.md`.
- **Out of scope, by design**: a general autonomous-agent framework; an MCP server, MCP transport, or MCP OAuth implementation; injecting WebMCP into arbitrary third-party websites; claims of production compliance, complete prompt-injection prevention, or final WebMCP-spec compatibility; headless/browserless agent execution; a generic reverse proxy that claims to understand domain-level authorization.
- **The audit log is evidence, not prevention.** Per the ADR's real-enforcement table, audit persistence proves what happened after the fact; it does not itself block anything. A gap or delay in audit writing (not expected in normal operation, but not independently verified under failure injection) would not weaken any of the enforcement above, but would weaken the ability to *prove* it happened correctly.
- **This is not a claim of complete prompt-injection prevention.** Untrusted content is rendered inert and never parsed as an instruction by the server, which closes the *policy-bypass* channel entirely. It does not close the *social-engineering-of-a-human-approver* channel — a sufficiently convincing piece of injected text sitting next to a genuine impact preview is still read by a human who could, in principle, be misled into approving something they shouldn't. Matrix row 20 mitigates this by visually separating server-derived from agent-supplied content, not by eliminating the possibility of human error.
- **WebMCP-specific entry points are on unstable ground.** The spec is an actively-churning Community Group draft, not a W3C Standard; `executeTool` (the Agent Console's invocation path) has no spec counterpart at all. Full detail and containment strategy are in `docs/limits.md` — flagged here because it means two of this document's "entry points" (real WebMCP, the Agent Console) are not guaranteed to remain reachable in their current form.
