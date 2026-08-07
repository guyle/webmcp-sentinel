# WebMCP Sentinel

A reference implementation of a small Release Operations SaaS application that exposes structured, browser-native tools to AI agents via [WebMCP](https://webmachinelearning.github.io/webmcp/) — without ever delegating authorization, consent, or write execution to the agent or the browser.

## Problem statement

WebMCP lets a web page register tools an AI agent can call directly in the browser. That is convenient, and also dangerous if misunderstood: the browser is not a trust boundary. An agent is an untrusted planner, not a trusted executor — its tool descriptions, its arguments, and any content it reads back (an incident comment, a tool result) are all untrusted input. A page that lets a registered tool actually change production state the moment an agent calls it has quietly moved authorization into JavaScript that any extension, dev-tools session, or manipulated agent can influence.

This project demonstrates the alternative: every consequential action goes through a **prepare → human review → approve → execute** pipeline enforced entirely by the server, regardless of whether the request arrived through WebMCP, the ordinary UI, or a raw API call. WebMCP is a convenience surface for *proposing* an action. It is never the surface that decides whether the action happens.

See `docs/adr/0001-architecture.md` for the full architecture decision record (including verified facts about the WebMCP platform itself), `docs/threat-model.md` for the security analysis, and `docs/policy-model.md` for the exact enforced rules.

## Architecture overview

```
apps/web             React + Vite + React Router. Renders the UI, detects WebMCP
                      support, registers tools via a narrow adapter
                      (apps/web/src/webmcp), shows the Agent Console dev tool,
                      renders server-derived impact previews, lets a human
                      approve/deny.
apps/server           Express. Owns authentication, authorization, policy
                      evaluation, the approval-request/grant lifecycle,
                      idempotency, write execution, audit persistence,
                      redaction. better-sqlite3 + Drizzle ORM (synchronous
                      driver, so the atomic "validate -> consume grant ->
                      execute -> audit" transaction has no async interleaving
                      to reason about).
packages/sentinel-core   Zod schemas (runtime validation and inferred static
                      types from one source), domain types, scope
                      definitions, risk classification, policy-decision and
                      audit-event schemas, redaction utilities, parameter
                      canonicalization + SHA-256 binding-hash computation.
                      No dependency on React, WebMCP, or Express -- importable
                      by both apps (types/schemas only for apps/web; schemas
                      AND policy logic for apps/server, the only place a
                      policy decision is actually enforced).
```

**Every entry point converges on the same `apps/server` routes**, authenticated by the same session middleware, validated by the same `sentinel-core` schemas. A request's `source` (`ui | webmcp | api`) is recorded for audit only and never changes what's authorized — proven by a parameterized test suite that asserts identical outcomes across all three (`docs/implementation-plan.md` §1.4).

Data flow for any write-intent action:

1. Agent (via the Agent Console → WebMCP) or human (via the ordinary UI) triggers an action.
2. `apps/server` authenticates the session, authorizes the scope, validates input, checks the target's current state, computes a fresh impact preview from the database, and creates an Approval Request.
3. A human reviews the server-derived preview and approves (a typed reason is required for `write_high` risk) or denies. Approving issues a single-use Approval Grant bound to the exact `(action, environment, targetId, parameters)` tuple by a SHA-256 hash.
4. The execute endpoint atomically validates and consumes the Grant, performs the write, and records an Audit Event at every step.

## Local setup

Requires Node.js >= 20.

```sh
npm install
npm run build   # builds packages/sentinel-core, apps/server, and apps/web -- required once before dev, since apps/server resolves sentinel-core via its built dist/
```

Then, in two terminals:

```sh
npm run dev -w apps/server   # http://localhost:3000 -- seeds the database on first run (sentinel.db)
npm run dev -w apps/web      # http://localhost:5173 -- proxies /api and /health to :3000
```

Open `http://localhost:5173` and sign in with one of the seed users below. The Vite dev proxy is required, not optional: the backend's CSRF check requires every write request to look same-origin (`Origin` + the unforgeable `Sec-Fetch-Site: same-origin` header), which only holds if the browser only ever talks to `:5173`.

`npm run check` runs lint, typecheck, the Vitest suite, and the production build, in that order — the same sequence CI runs.

## Seed users and permissions

Every seed user shares the fixed demo password `sentinel-demo-2026` (`apps/server/src/seed/seed-data.ts`).

| Email | Scopes | Notable absence |
|---|---|---|
| `dev@sentinel.demo` | `release:read` | No write scopes at all — useful for confirming reads never require approval. |
| `release-manager@sentinel.demo` | `release:read`, `deployment:retry`, `incident:create`, `staging:rollback` | No `production:rollback`. |
| `approver@sentinel.demo` | `release:read`, `production:rollback` | No `deployment:retry` or `incident:create`. |

Scopes are looked up server-side from a fixed `(action, environment)` table (`packages/sentinel-core/src/domain/risk.ts`) — never client-supplied, never per-tool. `release_rollback` on `development` has no rule at all (not "denied," simply absent); everything else maps to `write_low` except a production rollback, which is `write_high` and additionally requires a typed reason to approve.

## WebMCP prerequisites and feature detection

WebMCP is Chrome-only as of this writing, behind an origin trial (from Chrome 149) or the local development flag `chrome://flags/#enable-webmcp-testing` — not shipped by default in any browser, including the Chromium Playwright bundles (verified against primary sources; see `docs/verification-log.md`).

The app detects support with `'modelContext' in document` (`apps/web/src/webmcp/agent-tool-adapter.ts`) and never branches UI structure on the result beyond that check — registration is fire-and-forget, so no code path anywhere needs an `if (supported)` guard. When WebMCP is supported, the app registers a fixed set of six tools (`get_release_status`, `list_failed_deployments`, `get_incident_summary`, `prepare_deployment_retry`, `prepare_release_rollback`, `prepare_incident_creation`) for every authenticated session, regardless of that user's own permissions — an agent can always *attempt* an action and be denied server-side, which is itself part of what this project demonstrates. Deliberately absent: no `execute_*` tool is ever WebMCP-registered. An agent can propose an action as far as a pending Approval Request; only a human, through the review screen, can actually approve and execute it.

An **Agent Console** (a labeled dev-tool panel, not a real AI integration) appears once WebMCP is detected, letting a human pick a registered tool, edit its JSON arguments, and invoke it via Chrome's `executeTool` — itself a Chrome-only extension with no counterpart in the WebMCP spec. It carries no security responsibility: it is one more untrusted caller of the same HTTP endpoints the ordinary UI uses.

## Normal UI fallback

Without WebMCP, the app is unaffected beyond the Agent Console's absence. Every action reachable via WebMCP is also an ordinary button or form in the standard UI, driving the exact same server endpoints. Controls for actions the signed-in user lacks scope for are **disabled, never hidden** — the server re-checks the scope regardless, so this is UX polish, not a security boundary. Security behavior and the resulting audit trail are identical in both paths (`docs/implementation-plan.md` §1.4; `e2e/demo2-staging-retry.spec.ts` proves this directly by driving the *same* action's prepare step through WebMCP and its approval through the UI, then asserting on the resulting audit trace).

## How to run tests

```sh
npm run test              # Vitest: sentinel-core units, apps/server integration tests (supertest against the built app), apps/web's WebMCP adapter unit tests (jsdom)
npm run test:e2e          # Playwright, tier 1-2: all 8 required demos (docs/brief.md), against a real dev server + a stubbed-but-faithful WebMCP implementation
npm run test:e2e:tier3    # Playwright, tier 3 (optional, not part of CI): real Chrome, skips itself unless real WebMCP support is actually present
npm run check             # lint + typecheck + test + build
```

All security-relevant tests attach at the HTTP seam — a request against the actual built Express app — not at the level of an individual policy function, because the threat this project defends against is a crafted request bypassing a check, and only an HTTP-level test proves the check is actually wired into the route (`docs/implementation-plan.md` §1.1). The full 20-row adversarial matrix lives in `apps/server/test/security-matrix.test.ts`.

## Demo walkthrough

`docs/demo-script.md` has the full step-by-step walkthrough for all 8 required demos from `docs/brief.md`, both via the UI/Agent Console and via raw `curl`. Each demo also has a corresponding automated Playwright spec under `e2e/` (`demo1-readonly-status.spec.ts` through `demo8-fallback-flow.spec.ts`) that is the authoritative, continuously-verified version of the same walkthrough.

## Security limitations

This is a reference implementation, not a hardened or production-audited system. See `docs/limits.md` for the full list; the headline items:

- **Self-approval is permitted by design** (human-in-the-loop, not four-eyes/separation-of-duties) — the same user may prepare and then approve their own action.
- **Grant-consumption atomicity is proven for single-process, synchronous execution only** — correct under this project's tests, not independently verified under concurrent execution across multiple server processes.
- **The `source` audit field is client-asserted and unverifiable** — useful signal, never a security control, never read by any policy decision.
- **No claim of complete prompt-injection prevention.** Untrusted content (an incident comment, an agent-supplied parameter shown at approval time) is rendered inert and never parsed as an instruction, which closes the policy-bypass channel entirely — it does not close the possibility of a human approver being socially engineered by convincing text sitting next to a genuine impact preview.
- **WebMCP itself is on unstable ground**: an actively-churning Community Group draft, Chrome-only, with `executeTool` (what the Agent Console depends on) entirely absent from the spec. None of this weakens any enforcement, all of which is server-side and covered by tests that never touch a browser.

Explicitly out of scope: a general autonomous-agent framework, an MCP server/transport/OAuth implementation, headless/browserless agent execution, and a claim that the optional `deploy/nginx/` example provides or replaces domain-level authorization.
