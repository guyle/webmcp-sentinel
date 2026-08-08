---
status: accepted
---

# 0001: Architecture — WebMCP Sentinel

## Context

WebMCP Sentinel is a reference implementation showing how a SaaS application exposes structured, browser-native tools to AI agents without delegating authorization, consent, or write execution to the agent or the browser. The core premise: **AI agents are untrusted planners, not trusted executors.** Every consequential action must be enforced by deterministic, server-side controls, regardless of whether it was initiated through WebMCP, the normal UI, or a raw API call.

This ADR verifies the current WebMCP platform against primary sources, chooses a registration approach, and documents the system's components, trust boundaries, and which controls constitute real enforcement versus demonstration.

## WebMCP platform facts (verified 2026-08-07)

Sources: [WebMCP spec](https://webmachinelearning.github.io/webmcp/) (Draft Community Group Report, published 28 July 2026, not a W3C Standard), [Chrome WebMCP docs](https://developer.chrome.com/docs/ai/webmcp), [Chrome imperative API reference](https://developer.chrome.com/docs/ai/webmcp/imperative-api), [Chrome secure-tools guidance](https://developer.chrome.com/docs/ai/webmcp/secure-tools).

- **Entry point**: `document.modelContext`. Normative IDL: `partial interface Document { [SecureContext, SameObject] readonly attribute ModelContext modelContext; };`. Chrome's docs note **`navigator.modelContext` is deprecated in Chrome 150** — the API was recently renamed, which is direct evidence of ongoing churn (see Consequences).
- **`ModelContext` IDL** (spec):
  ```webidl
  [Exposed=Window, SecureContext]
  interface ModelContext : EventTarget {
    Promise<undefined> registerTool(ModelContextTool tool,
      optional ModelContextRegisterToolOptions options = {});
    Promise<sequence<RegisteredTool>> getTools(
      optional ModelContextGetToolOptions options = {});
    attribute EventHandler ontoolchange;
  };
  dictionary ModelContextTool {
    required DOMString name; USVString title; required DOMString description;
    object inputSchema; required ToolExecuteCallback execute; ToolAnnotations annotations;
  };
  dictionary ToolAnnotations { boolean readOnlyHint = false; boolean untrustedContentHint = false; };
  dictionary ModelContextRegisterToolOptions { AbortSignal signal; sequence<USVString> exposedTo; };
  callback ToolExecuteCallback = Promise<any> (object input);
  ```
- **`execute` returns `Promise<any>`, not `Promise<string>`.** Chrome's own examples all return plain strings. We return a JSON string (validate the structured result against its Zod schema, *then* `JSON.stringify`) — compatible with both the permissive IDL and Chrome's demonstrated usage, and unambiguous about the wire format.
- **`executeTool()` is NOT in the spec.** It does not appear anywhere in the spec IDL; the spec exposes only `registerTool`/`getTools`/`ontoolchange`, and tool invocation is otherwise performed out-of-band by the user agent's browser agent. `document.modelContext.executeTool(tool, inputJson, options?)` exists **in Chrome's implementation only**. This is load-bearing for Decision 2 and is called out there.
- **Unregistration** is via `AbortController`/`AbortSignal` passed at registration — there is no `removeTool()`.
- **Declarative API**: HTML form annotations, for simple form-submission-shaped tools. Not used here (see Decision 1).
- **Browser support**: Chrome only. Origin trial from Chrome 149, or the local development flag `chrome://flags/#enable-webmcp-testing`. Not shipped by default.
- **Requirements**: secure context; **origin-isolated documents** — verbatim: *"WebMCP is only available in origin-isolated documents… If a document has `document.domain` enabled (for example, by using the `Origin-Agent-Cluster: ?0` HTTP header), WebMCP APIs are disabled."* Chrome has assigned pages to origin-keyed agent clusters **by default since M106**, and the `document.domain` setter is immutable from Chrome 115, so the default satisfies this with no header. We nonetheless send `Origin-Agent-Cluster: ?1` explicitly — it is self-documenting and immune to a future default change. Also gated by the `tools` Permissions Policy, which **defaults to `self`** — exactly matching this project's same-origin-only requirement, so no explicit `Permissions-Policy` header is required, and `exposedTo` is deliberately left unset.
- **No headless support**: a browser tab or webview must be open. This independently confirms "no headless/browserless agent execution" as a real platform constraint, not a self-imposed scope limit.
- **Chrome's own security guidance**: expose tools only to trusted origins; `readOnlyHint`/`untrustedContentHint` are advisory metadata that help an agent decide when to prompt for confirmation — they are not enforcement; browser JS is explicitly not a trust boundary (a Chrome Extension with host permissions can manipulate the page regardless of WebMCP).

## Decision 1: Imperative API only, registered unconditionally

Tools are registered via the imperative API exclusively. The declarative (HTML-form) API maps one tool to one form submission; every write-intent tool here needs multi-step server-backed logic (authenticate, validate, compute a fresh impact preview, create an approval request) that doesn't correspond to a form submit.

`isSupported()` checks `'modelContext' in document`. `registerTool()` treats the returned promise as fire-and-forget, logging and no-op'ing on failure — it never throws synchronously, so call sites never need an `if (supported)` branch.

The full fixed set of six tools is registered for every authenticated session **regardless of the signed-in user's permissions**. This is deliberate, not an oversight: deciding *which tools exist* based on client-known permissions would itself be a client-side authorization decision — precisely what this project argues against. It also keeps demo #3 (unauthorized production-rollback attempt) reachable through the agent path: the tool must exist to be called and denied.

## Decision 2: an "Agent Console," not a live LLM integration

The demos and E2E tests need something to play "the agent." Depending on a live, integrated AI agent would make both non-deterministic and dependent on browser features outside this project's control. Instead, the UI includes an **Agent Console** — a clearly-labeled dev-tool panel where a human picks a registered tool (via `getTools()`), edits its JSON arguments, and invokes it via `document.modelContext.executeTool(...)`. Registration, the execute callback, and the server round-trip are all real; only the "decide to call this tool" step is human/script-driven rather than LLM-driven — acceptable because the agent's *decision* is exactly the untrusted part the architecture never relies on.

**Caveat, verified against the spec:** `executeTool` is a **Chrome-only extension with no spec counterpart** — the standard describes tool invocation as happening out-of-band in the user agent, with no script-visible invoke API. The Agent Console is therefore a *demonstration affordance built on a non-standard method*, not a portable part of the design. This is acceptable precisely because it carries no security responsibility: it is one more untrusted caller of the same HTTP endpoints the UI uses. If Chrome drops `executeTool`, the Agent Console breaks and nothing else does — every security property is enforced server-side and covered by tests that never touch the browser. The adapter confines this dependency to a single module.

## Decision 3: graceful fallback

When WebMCP is unavailable, the app is unaffected beyond the absence of the Agent Console: the same server endpoints, the same approval pipeline, the same audit trail. The standard UI shows every action available through WebMCP as an ordinary button/form, and — per Decision 6 — a disabled (not hidden) control state for actions the current user lacks scope for. Security behavior is identical in both paths because it lives entirely server-side (see Decision 5).

## System components

```
apps/web            React + Vite + React Router. Renders UI, detects WebMCP support,
                     registers tools via a narrow AgentToolAdapter, shows the Agent
                     Console, renders server-derived impact previews, lets a human
                     approve/reject. Also carries the explanatory layer (a scenario
                     tour, per-screen "why does it work this way" disclosures, and a
                     post-write summary of the controls that ran) -- the security
                     argument is the deliverable, so the app states it rather than
                     leaving it only in these documents. Styling is hand-written CSS
                     with no UI framework: a large transitive dependency tree is a
                     poor trade for a project whose claim is that it can be audited.
apps/server          Express. Owns authentication, authorization, policy evaluation,
                     approval-request/grant lifecycle, idempotency, write execution,
                     audit persistence, redaction. better-sqlite3 + Drizzle for
                     SQLite access — synchronous driver, so the atomic
                     "validate → consume grant → execute → audit" transaction has
                     no async interleaving to reason about.
packages/sentinel-core   Zod schemas (runtime validation + inferred static types
                     from one source), domain command/result types, scope
                     definitions, risk classifications, policy decision types,
                     approval-grant types, audit-event schemas, redaction
                     utilities, parameter canonicalization + SHA-256 hashing.
                     No dependency on React, WebMCP, or Express — importable by
                     both apps/web (types/schemas only, for typing responses and
                     local form validation) and apps/server (schemas AND policy
                     logic, the only place policy decisions are actually made).
```

Monorepo: plain **npm workspaces** — no Turborepo/pnpm/Nx. Three packages don't need build orchestration or a second package manager on top of Node.

## Data flow

1. Agent (via Agent Console → WebMCP) or human (via UI) triggers an action.
2. `apps/web` calls an `apps/server` endpoint through the same authenticated `fetch` path regardless of trigger source (`request source: webmcp | ui | api` is recorded for audit, not treated differently for authorization).
3. `apps/server` authenticates the session, authorizes the scope, validates input against `sentinel-core` Zod schemas, validates the resource's current state and transition, computes a fresh impact preview from the database, and — for write-intent actions — creates an Approval Request.
4. A human approves in the UI (typed reason required for `write_high`); the server issues an Approval Grant.
5. The execute endpoint atomically validates and consumes the grant, performs the write, and persists audit events at every step.

## Trust boundaries

- **Browser (untrusted)**: all React code, the WebMCP adapter, the Agent Console, tool `execute` callbacks. Can call any registered tool with any arguments; can be modified by extensions or dev tools. Never trusted for identity, scope, risk category, resource state, approval state, or target resource.
- **Network boundary**: HTTPS, HttpOnly + Secure + SameSite session cookie, and **both** `Origin` and `Sec-Fetch-Site` validation on every write endpoint. Verified: browsers add `Origin` to same-origin requests for every method except GET/HEAD, so it is reliably present on our POSTs. `Sec-Fetch-Site: same-origin` is the stronger of the two because the `Sec-` prefix makes it a **forbidden header name** — script cannot set or forge it — whereas `Origin` reasoning has historically been subtler. Requiring both costs nothing and neither is trusted alone.
- **Server (trusted, sole enforcement point)**: `apps/server`, using `sentinel-core`'s policy logic. This is the only place a "yes, allowed" decision is made.
- **`sentinel-core` itself is not a trust boundary by location** — it's a library. `apps/web` importing its schemas for local form validation does not make the client's validation authoritative; only calls made from `apps/server` are enforcement. This distinction is called out explicitly because a reader could otherwise assume "shared package" implies "shared trust."

See `docs/threat-model.md` for the full threat model (actors, entry points, prompt-injection/untrusted-content risks, residual risks).

## Why the backend enforces security, not WebMCP or a proxy

WebMCP's own metadata (`readOnlyHint`, `untrustedContentHint`) is advisory — it shapes how an agent *behaves*, not what the server *permits*. It has no way to express scopes, state machines, or approval bindings, and nothing stops a modified client from calling the underlying endpoint directly, bypassing WebMCP entirely. A reverse proxy (see the optional NGINX example) can only see request shape and rate — it has no visibility into domain state (is this release rollback-eligible? has this grant been consumed?), so it can't make authorization decisions without duplicating the server's domain logic, which would create a second, driftable source of truth. The only component with both the domain state and the authority to change it is `apps/server`.

## Real enforcement vs. demonstration/UI controls

| Control | Real enforcement? |
|---|---|
| Server-side scope check (prepare and execute) | Yes |
| Approval Grant atomic validate-and-consume | Yes |
| Idempotency key handling | Yes |
| Origin/CSRF check on write endpoints | Yes |
| State-transition validation | Yes |
| Audit event persistence | Yes (evidence, not prevention) |
| `readOnlyHint` / `untrustedContentHint` WebMCP annotations | No — advisory metadata for the agent |
| Disabled (not hidden) UI buttons for out-of-scope actions | No — UX polish; server re-checks regardless |
| WebMCP tool set being the "full" fixed list regardless of user permissions | N/A — intentional non-control, see Decision 1 |
| NGINX rate limiting / request-size limits / route allowlisting | No — coarse infrastructure control, not domain authorization |

## Other decisions from this design pass

- **Backend**: Express — the framework is plumbing; all security-relevant logic lives in `sentinel-core`, so the least "magic" HTTP framework keeps the reference readable.
- **Persistence**: `better-sqlite3` + Drizzle, chosen over Prisma for synchronous transactions and no codegen/engine binary.
- **Frontend data fetching**: plain `fetch` wrapped in typed client functions, no TanStack Query/SWR — action volume is small and this is a reference implementation meant to be read.
- **Schema validation**: Zod throughout `sentinel-core`, so every tool input/output has one source of truth for both its runtime schema and its static type (`z.infer`), eliminating hand-maintained type/schema drift in exactly the code (approval-grant hashing) where drift would be a security bug.
- **Login**: a real email/password form against seeded, hashed credentials — not a "pick a demo identity" selector, which would undercut the project's own thesis that identity is established server-side. Hashing uses **`node:crypto` scrypt** — a memory-hard KDF and the only password-hashing primitive in the Node standard library. (An earlier draft justified this as "avoids a native module"; that reasoning was wrong, since `better-sqlite3` is itself native. The correct argument is narrower: one native dependency is unavoidable for the database driver, and adding a second for something the standard library already does well is unnecessary.)
- **Permissions model**: users hold a flat `scopes: Scope[]` list directly; no Role entity. Three fixed seeded users don't warrant an RBAC admin surface.
- **Deployment history is append-only**: retries and rollbacks always create a new Deployment row; a release/environment's "active deployment" is derived (latest `succeeded` row), not a stored, denormalized flag that could drift out of sync.
- **Approval Grant is an opaque CSPRNG token**, not a JWT or other signed structure — atomic server-side consumption is required regardless, so a self-verifying token would add complexity without removing the need for DB state.
- **Parameter binding hash is SHA-256** over a hand-written canonicalized (recursively sorted-key) JSON of `{action, target, parameters}` together, so both target-substitution and parameter-substitution attacks fail the comparison. SHA-256 is the right choice even under a post-quantum threat model, and the strongest evidence is that **NIST uses it as the yardstick**: PQC security strength **Category 2** is defined as *"computational resources comparable to or greater than those required for collision search on a 256-bit hash function (e.g. SHA256/SHA3-256)"*. An algorithm cannot be the benchmark for post-quantum security and simultaneously be post-quantum-broken. Mechanically: Shor's algorithm breaks asymmetric primitives (RSA/ECDSA/ECDH) outright, which is what the PQC migration targets; against hashes, Grover gives only a quadratic speedup (preimage 2²⁵⁶ → 2¹²⁸). Brassard–Høyer–Tapp does reduce quantum collision search to ~2ⁿ/³, a nuance worth stating rather than glossing, but it demands infeasible quantum memory and NIST still treats SHA-256 collision resistance as a security benchmark. In any case the property in play here is preimage resistance within a 5-minute, single-use, server-rate-limited window — not long-horizon collision resistance.
- **Idempotency-key replay behavior (return cached result vs. hard-reject) is deploy-time configurable** via a `SecurityPolicyConfig` in `sentinel-core`, loaded with an environment-variable override at server startup — no runtime admin UI. Approval Grant single-use rejection is *not* configurable; it's a fixed invariant.
- **Correlation IDs are server-generated and server-owned**, never supplied by the client, threaded through stored records rather than re-sent on each call — preventing a tampered client from mislabeling its own audit trail.

## Considered and rejected

- **Declarative WebMCP API** — doesn't fit multi-step, server-backed write-intent tools (Decision 1).
- **Permission-gated tool registration** — would make tool visibility itself a client-side authorization decision, and would make demo #3 unreachable through the agent path (Decision 1).
- **pnpm / Turborepo / Nx** — unneeded orchestration for a 3-package repo.
- **Fastify** — nicer typed request handling, but adds a plugin-registration model for no gain here since `sentinel-core` already owns schema validation.
- **Prisma** — heavier tooling (codegen, engine binary, async-only) for a small SQLite demo; Drizzle + `better-sqlite3` gives simpler, synchronous transactions.
- **JWT-signed approval grants** — redundant given atomic DB-side consumption is required regardless.
- **Demo-identity-picker login** — would undercut the project's premise that the server, not the client, establishes identity.

## Consequences

- `sentinel-core` must remain free of React, WebMCP, and Express dependencies indefinitely — any future feature that tempts a direct dependency should instead add a type/schema that both `apps/web` and `apps/server` consume.
- Because tool registration is permission-blind, every write-intent tool's `execute` callback must assume it may be called by a user who will be denied — the "attempt and get denied" path is a first-class case, not an edge case.
- Deployment history grows without bound (append-only, no row mutation) — acceptable for a reference app; a production system would need a retention/archival story this project doesn't address.
- **The WebMCP surface will churn.** `navigator.modelContext` → `document.modelContext` happened at Chrome 150, and `executeTool` exists in Chrome without a spec counterpart. The adapter module and the Agent Console are the only two places allowed to reference `modelContext`; everything else — including every test that proves a security property — must remain reachable with WebMCP entirely absent. `docs/verification-log.md` records what was checked and when, so drift is detectable rather than silent.
- **Self-approval is permitted, by design.** The same user may prepare an action and approve it (demos 2 and 4 depend on this). The control being demonstrated is *human-in-the-loop*, not *four-eyes* separation of duties: the threat model is an agent acting without human consent, not a malicious authorized insider. This must be stated plainly in `docs/threat-model.md` and `docs/limits.md`, because a reviewer will otherwise reasonably assume the stronger property.
