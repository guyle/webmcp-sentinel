# Security Policy

WebMCP Sentinel is a security-focused **reference implementation**, not a production service — there is no deployed instance to attack, and the demo credentials/data are intentionally public. Even so, correctness of the security claims is the entire point of the project, so reports are very welcome.

## Reporting

If you find a flaw in an **enforced property** — a way to execute a write without a valid grant, bypass the binding hash, replay a consumed grant, escalate scope, defeat the CSRF checks, get untrusted content interpreted as markup/instructions, or make the audit trail lie — please report it via [GitHub's private vulnerability reporting](../../security/advisories/new) rather than a public issue. Expect an acknowledgment within a week.

Things documented as **known limits** (`docs/limits.md`) — self-approval, single-process atomicity, the client-asserted `source` field — are stated residual risks, not vulnerabilities; issues and PRs discussing them are welcome in the open.

A report that comes with a failing test against `apps/server/test/` (the HTTP seam) is the gold standard here — the adversarial matrix in `apps/server/test/security-matrix.test.ts` shows the house style.
