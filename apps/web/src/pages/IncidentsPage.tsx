import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import type { Environment, IncidentSeverity } from "sentinel-core";
import { fetchIncidentSummary, prepareIncidentCreation, ApiError } from "../lib/api.js";
import { ScopeGatedButton } from "../components/ScopeGatedButton.js";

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

  function load() {
    setLoading(true);
    fetchIncidentSummary()
      .then((response) => setIncidents(response.data.incidents))
      .catch((err: unknown) => setError(err instanceof ApiError ? err.message : "Failed to load incidents."))
      .finally(() => setLoading(false));
  }

  useEffect(load, []);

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

  if (loading) return <p>Loading...</p>;

  return (
    <section>
      <h1>Incidents</h1>
      {error ? <p role="alert">{error}</p> : null}

      <form onSubmit={(event) => void handleReport(event)}>
        <h2>Report an incident</h2>
        <label>
          Environment
          <select value={environment} onChange={(event) => setEnvironment(event.target.value as Environment)}>
            {ENVIRONMENTS.map((env) => (
              <option key={env} value={env}>
                {env}
              </option>
            ))}
          </select>
        </label>
        <label>
          Title
          <input value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={200} />
        </label>
        <label>
          Severity
          <select value={severity} onChange={(event) => setSeverity(event.target.value as IncidentSeverity)}>
            {SEVERITIES.map((sev) => (
              <option key={sev} value={sev}>
                {sev}
              </option>
            ))}
          </select>
        </label>
        <ScopeGatedButton requiredScope="incident:create" type="submit">
          Report incident
        </ScopeGatedButton>
      </form>

      {incidents.map((incident) => (
        <article key={incident.id}>
          <h2>{incident.title}</h2>
          <p>
            {incident.environment} &middot; {incident.severity} &middot; {incident.status}
          </p>
          <div>
            <p>
              <em>
                Comments may include user-generated or externally-sourced text. They are displayed as plain data
                below and are never interpreted as instructions.
              </em>
            </p>
            <ul>
              {incident.comments.map((comment, index) => (
                <li key={index} data-untrusted-content="true">
                  <strong>{comment.author}</strong> <span>({new Date(comment.createdAt).toISOString()})</span>
                  {/*
                    Plain JSX text interpolation only -- React escapes this
                    automatically. Never dangerouslySetInnerHTML, never a
                    markdown/HTML renderer, for exactly this field: it is the
                    canonical untrusted-content surface (CONTEXT.md
                    "Comment"), and Demo 7 depends on it staying inert no
                    matter what it contains.
                  */}
                  <p>{comment.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </article>
      ))}
    </section>
  );
}
