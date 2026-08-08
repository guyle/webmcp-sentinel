import { Link } from "react-router-dom";
import { DEMOS, WEBMCP_PRIMER, type Demo } from "../content/demos.js";
import { Badge } from "../components/ui.js";

function DemoCard({ demo }: { demo: Demo }) {
  return (
    <article className="card demo-card" id={`demo-${demo.id}`}>
      <div className="spread">
        <h3>
          <span className="demo-num">{demo.id}</span> {demo.title}
        </h3>
        <Badge tone={demo.kind === "attack" ? "deny" : "trusted"}>
          {demo.kind === "attack" ? "attack — refused" : "normal flow"}
        </Badge>
      </div>

      <p className="demo-scenario">{demo.scenario}</p>

      <div className="demo-grid">
        <div className="provenance provenance-unverified">
          <span className="provenance-label">The risk</span>
          <span>{demo.risk}</span>
        </div>
        <div className="provenance provenance-trusted">
          <span className="provenance-label">What prevents it</span>
          <span>{demo.mitigation}</span>
        </div>
      </div>

      <details className="explainer">
        <summary>Try it yourself</summary>
        <div className="explainer-body">
          <ol className="demo-steps">
            {demo.tryIt.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <p className="row">
            <Link to={demo.tryIt.href} className="demo-cta">
              {demo.tryIt.label} →
            </Link>
          </p>
          <p className="hint">
            Verified continuously by <code className="mono">{demo.spec}</code>
          </p>
        </div>
      </details>
    </article>
  );
}

export function DemosPage() {
  const flows = DEMOS.filter((demo) => demo.kind === "flow");
  const attacks = DEMOS.filter((demo) => demo.kind === "attack");

  return (
    <section>
      <h1>What this demo shows</h1>
      <p className="page-intro">
        This is a small release-operations app — deployments, rollbacks, incidents — built to answer one question:{" "}
        <strong>what should happen when an AI agent, rather than a person, asks the application to do something?</strong>{" "}
        Each scenario below is a real, runnable flow, and each is verified by an automated test on every commit.
      </p>

      <div className="card">
        <h2>First, what is WebMCP?</h2>
        <p>{WEBMCP_PRIMER.what}</p>
        <p>{WEBMCP_PRIMER.why}</p>
        <p>
          <strong>{WEBMCP_PRIMER.stance}</strong>
        </p>
        <p className="hint">{WEBMCP_PRIMER.status}</p>
      </div>

      <div className="card">
        <h2>The shape of every write in this app</h2>
        <ol className="pipeline-explain">
          <li>
            <strong>Propose.</strong> An agent — or a person — asks for something. The server validates it, checks the
            caller&apos;s permissions, confirms the target is in a state where the action makes sense, and computes a
            preview <em>from its own data</em>. Nothing has changed yet.
          </li>
          <li>
            <strong>Review.</strong> A human reads that preview and decides. This step cannot be skipped or automated
            away, because the thing that authorizes execution is created here and nowhere else.
          </li>
          <li>
            <strong>Execute.</strong> Approval mints a single-use grant, cryptographically bound to exactly what was
            approved. The server re-checks permissions and state, consumes the grant atomically, and only then writes.
          </li>
          <li>
            <strong>Prove.</strong> Every step above — including every refusal — appends to an immutable audit trail
            under one correlation ID.
          </li>
        </ol>
        <p className="hint">
          The interesting property is that this is identical whether the request came from an agent, this UI, or{" "}
          <code className="mono">curl</code>. There is no privileged path.
        </p>
      </div>

      <h2 className="section-head">Normal operation</h2>
      <p className="hint section-sub">What the pattern looks like when everything is legitimate.</p>
      {flows.map((demo) => (
        <DemoCard key={demo.id} demo={demo} />
      ))}

      <h2 className="section-head">Attacks the server refuses</h2>
      <p className="hint section-sub">
        Each of these is a real attempt, run against the real server. None of them are stopped by the browser.
      </p>
      {attacks.map((demo) => (
        <DemoCard key={demo.id} demo={demo} />
      ))}

      <div className="card">
        <h2>What this deliberately does not claim</h2>
        <ul>
          <li>
            <strong>It is not four-eyes approval.</strong> The same person may propose and approve. The property shown
            is that an agent cannot act without <em>a</em> human, not that two humans must agree.
          </li>
          <li>
            <strong>It does not solve prompt injection.</strong> Injected text cannot influence a policy decision here,
            because no decision reads free text. It can still try to mislead the human reading the approval screen.
          </li>
          <li>
            <strong>It is a reference implementation, not a product.</strong> The full list of limits is in{" "}
            <code className="mono">docs/limits.md</code>, and the reasoning behind each control is in{" "}
            <code className="mono">docs/threat-model.md</code>.
          </li>
        </ul>
      </div>
    </section>
  );
}
