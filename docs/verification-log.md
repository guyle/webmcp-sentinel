# Verification Log

Facts in `docs/adr/0001-architecture.md` and `docs/implementation-plan.md` that were checked against primary sources, with the date checked. WebMCP is a moving target — `navigator.modelContext` was renamed to `document.modelContext` as recently as Chrome 150 — so re-verify before trusting anything here.

## Verified 2026-08-07

### WebMCP API surface

| Claim | Verdict | Source |
|---|---|---|
| Entry point is `document.modelContext` | **Confirmed.** `partial interface Document { [SecureContext, SameObject] readonly attribute ModelContext modelContext; };` | [WebMCP spec](https://webmachinelearning.github.io/webmcp/) |
| `navigator.modelContext` is obsolete | **Confirmed** — "deprecated in Chrome 150. Use `document.modelContext` instead." | [Chrome imperative API](https://developer.chrome.com/docs/ai/webmcp/imperative-api) |
| `registerTool` returns a promise | **Confirmed.** `Promise<undefined> registerTool(ModelContextTool, optional ModelContextRegisterToolOptions)` | [WebMCP spec](https://webmachinelearning.github.io/webmcp/) |
| `execute` returns `Promise<string>` | **CORRECTED.** IDL is `callback ToolExecuteCallback = Promise<any> (object input)` — `any`, not `string`. Chrome's examples all return plain strings. We return a JSON string. | [WebMCP spec](https://webmachinelearning.github.io/webmcp/) |
| `executeTool()` is part of WebMCP | **CORRECTED — it is not.** Absent from the spec IDL, which exposes only `registerTool`, `getTools`, `ontoolchange`; the spec describes invocation as out-of-band by the user agent's browser agent, with no script-visible invoke API. `executeTool` is Chrome-only. | [WebMCP spec](https://webmachinelearning.github.io/webmcp/), [Chrome imperative API](https://developer.chrome.com/docs/ai/webmcp/imperative-api) |
| Annotations are `readOnlyHint` / `untrustedContentHint` | **Confirmed.** `dictionary ToolAnnotations { boolean readOnlyHint = false; boolean untrustedContentHint = false; };` | [WebMCP spec](https://webmachinelearning.github.io/webmcp/) |
| Unregistration via `AbortSignal`, no `removeTool()` | **Confirmed.** `dictionary ModelContextRegisterToolOptions { AbortSignal signal; sequence<USVString> exposedTo; };` | [WebMCP spec](https://webmachinelearning.github.io/webmcp/), [Chrome imperative API](https://developer.chrome.com/docs/ai/webmcp/imperative-api) |
| Annotations are advisory, not enforcement | **Confirmed** — "Use the `readOnlyHint` on tools that don't change state. This allows the agent to make better decisions about when to ask for user confirmations." | [Chrome secure-tools](https://developer.chrome.com/docs/ai/webmcp/secure-tools) |
| Browser JS is not a trust boundary | **Inferred, not stated — corrected 2026-08-08 (this row previously read "Confirmed").** Chrome writes only that extensions with `host_permission` "can manipulate the page by running custom JavaScript, even without WebMCP." The conclusion follows from that — if arbitrary JavaScript can be injected into the page, nothing the page's JavaScript enforces is a boundary against the party injecting it — but Chrome does not write the conclusion. It is this project's inference, and the tagline that states it is this project's claim, not a citation. | [Chrome secure-tools](https://developer.chrome.com/docs/ai/webmcp/secure-tools) |

Also noted: `RegisteredTool` returns `inputSchema` as a `DOMString` (serialized), not the `object` accepted at registration; `getTools()` accepts a `fromOrigins` filter and `ModelContext` fires `toolchange`.

### Platform requirements

| Claim | Verdict | Source |
|---|---|---|
| Chrome-only; origin trial from Chrome 149 or `chrome://flags/#enable-webmcp-testing` | **Confirmed.** Page last updated 2026-06-09. | [Chrome WebMCP](https://developer.chrome.com/docs/ai/webmcp) |
| Origin isolation required | **Confirmed** — "WebMCP is only available in origin-isolated documents… If a document has `document.domain` enabled (for example, by using the `Origin-Agent-Cluster: ?0` HTTP header), WebMCP APIs are disabled." | [Chrome WebMCP](https://developer.chrome.com/docs/ai/webmcp) |
| Default satisfies it without a header | **Confirmed** — origin-keyed agent clusters are the default from M106, and the `document.domain` setter is immutable from Chrome 115. We still send `Origin-Agent-Cluster: ?1` explicitly as documentation and future-proofing. | [Chrome: document.domain deprecation](https://developer.chrome.com/blog/document-domain-setter-deprecation), [Origin-Agent-Cluster (MDN)](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Origin-Agent-Cluster) |
| `tools` Permissions Policy defaults to `self` | **Confirmed** — "allows tool registration in top-level and same-origin contexts, and disables it for cross-origin iframes." Matches our same-origin-only requirement; `exposedTo` left unset. | [Chrome WebMCP](https://developer.chrome.com/docs/ai/webmcp) |
| No headless support | **Confirmed** — "A browser tab or a webview must be opened." | [Chrome WebMCP](https://developer.chrome.com/docs/ai/webmcp) |
| Spec status | **Confirmed** — Draft Community Group Report, 28 July 2026. Not a W3C Standard, not on the standards track. | [WebMCP spec](https://webmachinelearning.github.io/webmcp/) |

### CSRF defense

| Claim | Verdict | Source |
|---|---|---|
| `Origin` is present on same-origin POSTs | **Confirmed** — user agents add `Origin` to "same-origin requests except for `GET` or `HEAD`", i.e. it *is* added to same-origin POST/PUT/PATCH/DELETE. | [MDN: Origin](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Origin) |
| `Sec-Fetch-Site` is unforgeable by script | **Confirmed** — forbidden request header ("Yes (`Sec-` prefix)"), so only the browser can set it. Value `same-origin` means initiator and server share scheme+host+port. | [MDN: Sec-Fetch-Site](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Sec-Fetch-Site) |

**Resulting change:** validate **both** headers on writes rather than `Origin` alone. `Sec-Fetch-Site` is the stronger signal because it is structurally unforgeable from script.

### Cryptography

| Claim | Verdict | Source |
|---|---|---|
| SHA-256 is sound under a post-quantum threat model | **Confirmed, and citable at the strongest level.** NIST *defines* PQC security strength Category 2 as "computational resources comparable to or greater than those required for collision search on a 256-bit hash function (e.g. SHA256/SHA3-256)" — SHA-256 is the measuring stick for post-quantum security, not a casualty of it. Categories 1/3/5 are AES key search; 2/4 are hash collision search. | [NIST PQC security evaluation criteria](https://csrc.nist.gov/projects/post-quantum-cryptography/post-quantum-cryptography-standardization/evaluation-criteria/security-(evaluation-criteria)) |
| Quantum threat is to asymmetric, not symmetric, primitives | **Confirmed.** Shor breaks RSA/ECDSA/ECDH outright — the reason the PQC migration exists. Grover gives only a quadratic speedup against preimage search (2²⁵⁶ → 2¹²⁸). | [NIST IR 8105](https://csrc.nist.gov/pubs/ir/8105/final) |
| "Grover is the only quantum attack on hashes" | **Nuance added.** Brassard–Høyer–Tapp reduces quantum collision search to ~2ⁿ/³, but requires infeasible quantum memory. Stated explicitly in the ADR rather than glossed. | [NIST IR 8105](https://csrc.nist.gov/pubs/ir/8105/final) |

## Not independently verified

- `better-sqlite3` prebuilt-binary availability on the exact Node/Windows matrix used in CI — will surface in Phase 0.
- Whether Playwright's bundled Chromium can enable WebMCP via flags. Deliberately not depended on: the three-tier strategy in the implementation plan keeps CI green without it.
