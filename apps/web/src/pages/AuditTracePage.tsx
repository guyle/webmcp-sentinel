import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import type { AuditEvent } from "sentinel-core";
import { fetchAuditTrace, ApiError } from "../lib/api.js";

export function AuditTracePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialId = searchParams.get("correlationId") ?? "";
  const [input, setInput] = useState(initialId);
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function load(correlationId: string) {
    if (!correlationId) return;
    setLoading(true);
    setError(null);
    fetchAuditTrace(correlationId)
      .then((response) => setEvents(response.events))
      .catch((err: unknown) => {
        setEvents(null);
        setError(err instanceof ApiError ? err.message : "Failed to load audit trace.");
      })
      .finally(() => setLoading(false));
  }

  // Re-runs only when the URL's correlationId changes (initial load, or after
  // handleSubmit below updates it), not on every keystroke in the input.
  useEffect(() => {
    if (initialId) load(initialId);
  }, [initialId]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSearchParams(input ? { correlationId: input } : {});
    load(input);
  }

  return (
    <section>
      <h1>Audit trace</h1>
      <form onSubmit={handleSubmit}>
        <label>
          Correlation ID
          <input value={input} onChange={(event) => setInput(event.target.value)} placeholder="correlation ID from an action result" />
        </label>
        <button type="submit">Look up</button>
      </form>

      {loading ? <p>Loading...</p> : null}
      {error ? <p role="alert">{error}</p> : null}

      {events ? (
        events.length === 0 ? (
          <p>No audit events for this correlation ID.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Occurred at</th>
                <th>Event type</th>
                <th>Actor</th>
                <th>Source</th>
                <th>Action</th>
                <th>Risk</th>
                <th>Targets</th>
                <th>Policy decision</th>
                <th>Approval request</th>
                <th>Approval grant</th>
                <th>Outcome</th>
                <th>Error code</th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => (
                <tr key={event.id}>
                  <td>{new Date(event.occurredAt).toISOString()}</td>
                  <td>{event.eventType}</td>
                  <td>{event.actorId ?? "-"}</td>
                  <td>{event.requestSource}</td>
                  <td>{event.action}</td>
                  <td>{event.riskCategory ?? "-"}</td>
                  <td>{event.targetResourceIds.join(", ") || "-"}</td>
                  <td>{event.policyDecision ?? "-"}</td>
                  <td>{event.approvalRequestId ?? "-"}</td>
                  <td>{event.approvalGrantId ?? "-"}</td>
                  <td>{event.outcome ?? "-"}</td>
                  <td>{event.safeErrorCode ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )
      ) : null}
    </section>
  );
}
