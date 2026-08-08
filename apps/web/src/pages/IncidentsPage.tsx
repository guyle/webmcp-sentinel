import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import type { Environment, IncidentSeverity } from "sentinel-core";
import { fetchIncidentSummary, prepareIncidentCreation, ApiError } from "../lib/api.js";
import { ScopeGatedButton } from "../components/ScopeGatedButton.js";
import { Alert, Badge, Timestamp } from "../components/ui.js";
import { Explainer } from "../components/Explainer.js";

interface CommentRow {
  readonly author: string;
  readonly body: string;
  readonly createdAt: number;
}

interface IncidentRow {
  readonly id: string;
  readonly environment: Environment;
  readonly title: string;
  readonly severity: IncidentSeverity;
  readonly status: "open" | "resolved";
  readonly createdAt: number;
  readonly comments: readonly CommentRow[];
}

const ENVIRONMENTS: Environment[] = ["development", "staging", "production"];
const SEVERITIES: IncidentSeverity[] = ["low", "medium", "high", "critical"];

export function IncidentsPage() {
  const [incidents, setIncidents] = useState<IncidentRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [environment, setEnvironment] = useState<Environment>("staging");
  const [title, setTitle] = useState("");
  const [severity, setSeverity] = useState<IncidentSeverity>("medium");
  const navigate = useNavigate();

  useEffect(() => {
    fetchIncidentSummary()
      .then((response) => setIncidents(response.data.incidents))
      .catch((err: unknown) => setError(err instanceof ApiError ? err.message : "Failed to load incidents."))
      .finally(() => setLoading(false));
  }, []);

  async function handleReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    try {
      const prepared = await prepareIncidentCreation({ environment, title, severity });
      void navigate(`/approvals/${prepared.approvalRequestId}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to prepare incident.");
    }
  }

  if (loading) return <p className="loading">Loading…</p>;

  return (
    <section>
      <h1>Incidents</h1>
      <p className="page-intro">
        Incident comments are the canonical untrusted-content surface in this app: they may be written by anyone, or
        forwarded from an external system. They are displayed as inert data and are never interpreted as instructions
        by the server or by an agent reading them.
      </p>

      {error ? <Alert tone="error">{error}</Alert> : null}

      <div className="card">
        <h2>Report an incident</h2>
        <form onSubmit={(event) => void handleReport(event)}>
          <div className="row" style={{ alignItems: "flex-start" }}>
            <label style={{ flex: "0 0 10rem" }}>
              Environment
              <select value={environment} onChange={(event) => setEnvironment(event.target.value as Environment)}>
                {ENVIRONMENTS.map((env) => (
                  <option key={env} value={env}>
                    {env}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ flex: 1, minWidth: "16rem" }}>
              Title
              <input type="text" value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={200} />
            </label>
            <label style={{ flex: "0 0 9rem" }}>
              Severity
              <select value={severity} onChange={(event) => setSeverity(event.target.value as IncidentSeverity)}>
                {SEVERITIES.map((sev) => (
                  <option key={sev} value={sev}>
                    {sev}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <ScopeGatedButton requiredScope="incident:create" type="submit">
            Propose incident
          </ScopeGatedButton>
        </form>
      </div>

      <Explainer question="Why is this content fenced off?">
        <p>
          Comments here stand in for any text an agent might read and treat as trustworthy: a ticket, a webhook
          payload, a customer email. The seeded incident below contains a deliberate prompt-injection attempt telling
          the reader to perform a production rollback.
        </p>
        <p>
          It is shown in full rather than filtered, because filtering is a losing game. Two things make it harmless.
          The text renders as literal characters and never as markup, so it cannot execute in this page. And no
          authorization decision anywhere in the server reads free text — risk level, required permission, and whether
          approval is needed all come from a fixed table keyed on the action and environment. There is nothing for the
          words to influence.
        </p>
      </Explainer>

      {incidents.map((incident) => (
        <article className="card" key={incident.id}>
          <div className="spread">
            <h2>{incident.title}</h2>
            <span className="row">
              <Badge tone={incident.environment === "production" ? "deny" : "neutral"}>{incident.environment}</Badge>
              <Badge tone={incident.severity === "critical" || incident.severity === "high" ? "deny" : "neutral"}>
                {incident.severity}
              </Badge>
              <Badge tone={incident.status === "open" ? "unverified" : "allow"}>{incident.status}</Badge>
            </span>
          </div>
          <p className="hint">
            Opened <Timestamp value={incident.createdAt} />
          </p>

          {incident.comments.length > 0 ? (
            <div className="untrusted-region">
              <p className="untrusted-banner">
                ⚠ Untrusted content — displayed as literal text, never executed or obeyed
              </p>
              {incident.comments.map((comment, index) => (
                <div className="comment" key={index} data-untrusted-content="true">
                  <p className="comment-meta">
                    {comment.author} · <Timestamp value={comment.createdAt} />
                  </p>
                  {/*
                    Plain JSX text interpolation only -- React escapes this
                    automatically. Never dangerouslySetInnerHTML, never a
                    markdown/HTML renderer, for exactly this field: it is the
                    canonical untrusted-content surface (CONTEXT.md
                    "Comment"), and Demo 7 depends on it staying inert no
                    matter what it contains.
                  */}
                  <p className="comment-body">{comment.body}</p>
                </div>
              ))}
            </div>
          ) : null}
        </article>
      ))}
    </section>
  );
}
