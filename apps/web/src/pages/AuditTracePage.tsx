import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import type { AuditEvent, AuditTraceSummary } from "sentinel-core";
import { fetchAuditTrace, fetchRecentAuditTraces, ApiError } from "../lib/api.js";
import { Alert, Badge, ShortId, Timestamp } from "../components/ui.js";
import { Explainer } from "../components/Explainer.js";

/**
 * The audit trail is the evidence half of this project's argument, so it is
 * rendered as a readable lifecycle rather than a table dump: events grouped
 * into the phase they belong to, allow/deny carried by colour, and the
 * secondary detail (target, grant, error code) demoted beneath each event
 * instead of spread across eleven columns.
 */
/**
 * Phases advance monotonically through the pipeline rather than being looked
 * up per event type. A single correlation spans several HTTP calls, and the
 * same event type (authorization_decision, policy_decision) legitimately
 * recurs in more than one of them -- mapping type-to-phase individually made
 * the headings oscillate and read as noise. Instead the phase changes only
 * when an event that genuinely closes a stage is passed, which produces the
 * same three segments the approval screen's stepper shows.
 */
type Phase = "Proposal" | "Human approval" | "Execution" | "Read";

function advancePhase(current: Phase, eventType: string): Phase {
  if (eventType === "approval_request_created") return "Human approval";
  if (eventType === "approval_granted" || eventType === "approval_denied" || eventType === "approval_expired") {
    return "Execution";
  }
  return current;
}

function initialPhase(events: readonly AuditEvent[]): Phase {
  return events.every((event) => event.eventType.startsWith("read_")) ? "Read" : "Proposal";
}

export function AuditTracePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialId = searchParams.get("correlationId") ?? "";
  const [input, setInput] = useState(initialId);
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [recent, setRecent] = useState<AuditTraceSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback((correlationId: string) => {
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
  }, []);

  useEffect(() => {
    if (initialId) {
      setInput(initialId);
      load(initialId);
    }
  }, [initialId, load]);

  useEffect(() => {
    fetchRecentAuditTraces()
      .then((response) => setRecent(response.traces))
      .catch(() => undefined);
  }, [events]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSearchParams(input ? { correlationId: input } : {});
    load(input);
  }

  let phase: Phase = events ? initialPhase(events) : "Proposal";
  let renderedPhase = "";

  return (
    <section>
      <h1>Audit trace</h1>
      <p className="page-intro">
        Every action — allowed or refused, from the UI or from an agent — writes an append-only event chain sharing one
        correlation ID. This is the same data an auditor would read; the UI has no privileged view of it.
      </p>

      <Explainer question="What am I looking at?">
        <p>
          One <strong>correlation ID</strong> spans a whole logical action, however many HTTP requests it took — the
          proposal, the human decision, and the execution all share one. That is what lets you reconstruct
          &ldquo;who asked for what, who approved it, and what the server decided&rdquo; after the fact.
        </p>
        <p>
          Refusals are recorded exactly like successes; a denied request produces a trace too. The table is append-only
          and enforced as such by database triggers, not by convention — nothing in the application can edit or delete
          an event once written.
        </p>
      </Explainer>

      <div className="card">
        <form onSubmit={handleSubmit} className="input-inline">
          <label>
            Correlation ID
            <input
              type="text"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="e.g. 352a9bf6-d1e6-4590-8a6b-…"
            />
          </label>
          <button type="submit" className="btn-primary">
            Look up
          </button>
        </form>
      </div>

      {loading ? <p className="loading">Loading…</p> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}

      {events && !loading ? (
        events.length === 0 ? (
          <p className="empty">No audit events for that correlation ID.</p>
        ) : (
          <div className="card">
            <div className="spread">
              <h2>{events.length} events</h2>
              <span className="hint">
                <ShortId value={events[0]?.correlationId ?? ""} />
              </span>
            </div>
            <ul className="timeline">
              {events.map((event, index) => {
                const showPhase = phase !== renderedPhase;
                const phaseLabel = phase;
                renderedPhase = phase;
                phase = advancePhase(phase, event.eventType);
                const tone = event.policyDecision === "deny" || event.outcome === "failure" ? "deny" : event.policyDecision === "allow" || event.outcome === "success" ? "allow" : "";

                return (
                  <li key={event.id}>
                    {showPhase ? <p className="tl-phase">{phaseLabel}</p> : null}
                    <div className="tl-item">
                      <span className="tl-rail">
                        <span className={`tl-dot${tone ? ` tl-dot-${tone}` : ""}`} />
                        {index < events.length - 1 ? <span className="tl-line" /> : null}
                      </span>
                      <div className="tl-body">
                        <span className="tl-head">
                          <span className="tl-event">{event.eventType}</span>
                          {event.outcome ? <Badge tone={event.outcome === "success" ? "allow" : "deny"}>{event.outcome}</Badge> : null}
                          {event.safeErrorCode ? <Badge tone="deny" mono>{event.safeErrorCode}</Badge> : null}
                          <Badge tone="neutral">{event.requestSource}</Badge>
                          <span className="tl-time">
                            <Timestamp value={event.occurredAt} />
                          </span>
                        </span>
                        <span className="tl-detail">
                          <span>{event.action}</span>
                          {event.riskCategory ? <span>{event.riskCategory}</span> : null}
                          {event.targetResourceIds.length > 0 ? (
                            <span>
                              target <ShortId value={event.targetResourceIds[0] ?? ""} />
                            </span>
                          ) : null}
                          {event.approvalGrantId ? (
                            <span>
                              grant <ShortId value={event.approvalGrantId} />
                            </span>
                          ) : null}
                        </span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )
      ) : null}

      {recent.length > 0 ? (
        <div className="card">
          <h2>Recent activity</h2>
          <p className="hint">Every logical action performed against this instance, newest first.</p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Action</th>
                  <th>Outcome</th>
                  <th>Source</th>
                  <th>Events</th>
                  <th>When</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {recent.map((trace) => (
                  <tr key={trace.correlationId}>
                    <td>{trace.action}</td>
                    <td>
                      <Badge tone={trace.outcome === "success" ? "allow" : trace.outcome === "failure" ? "deny" : "neutral"}>
                        {trace.outcome}
                      </Badge>
                    </td>
                    <td>
                      <Badge tone="neutral">{trace.requestSource}</Badge>
                    </td>
                    <td>{trace.eventCount}</td>
                    <td>
                      <Timestamp value={trace.startedAt} />
                    </td>
                    <td>
                      <button
                        type="button"
                        onClick={() => {
                          setInput(trace.correlationId);
                          setSearchParams({ correlationId: trace.correlationId });
                        }}
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </section>
  );
}
