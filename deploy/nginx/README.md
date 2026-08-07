# Optional edge/proxy example

`nginx.conf` is an illustrative, not required, example of infrastructure sitting in front of `apps/server` and `apps/web`. Nothing in this project depends on it existing — every security property claimed by this repository is proven directly against `apps/server` (see `docs/threat-model.md`, `docs/policy-model.md`) and holds identically whether or not anything is deployed in front of it.

It demonstrates coarse, infrastructure-level controls only: a TLS termination placeholder, a request-size limit, rate limiting scoped to the agent-action API routes, structured JSON access logs, and a narrow route allowlist. It does **not** attempt to derive domain-level permissions, replace application authorization, add WebMCP support to a third-party site, or make any approval/business-state decision — `apps/server`'s session, scope, approval, and state-transition checks run on every request that reaches it regardless of what this proxy does or doesn't do in front.

Placeholder values throughout (certificate paths, upstream ports, rate-limit numbers, log paths) — this is a starting point to adapt, not a config to copy verbatim into a real deployment.
