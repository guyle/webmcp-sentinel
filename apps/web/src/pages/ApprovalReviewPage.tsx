import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import type { ApprovalRequestView, ExecuteResponse, IncidentSeverity } from "sentinel-core";
import {
  fetchApprovalRequest,
  approveRequest,
  denyRequest,
  executeDeploymentRetry,
  executeReleaseRollback,
  executeIncidentCreation,
  ApiError,
} from "../lib/api.js";
import { ImpactPreviewCard } from "../components/ImpactPreviewCard.js";
import { ScopeGatedButton } from "../components/ScopeGatedButton.js";
import { Alert, RiskBadge, ShortId, StatusBadge, Stepper, Timestamp, type Step } from "../components/ui.js";
import { Explainer, EnforcementSummary } from "../components/Explainer.js";

const ACTION_LABELS: Record<string, string> = {
  deployment_retry: "Retry a failed deployment",
  release_rollback: "Roll back a release",
  incident_creation: "Open an incident",
};

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function optionalStr(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** Fresh per submit attempt: an idempotency key exists to make one client's retry of one call safe, not to be reused across distinct calls. */
function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

export function ApprovalReviewPage() {
  const { id } = useParams<{ id: string }>();
  const [request, setRequest] = useState<ApprovalRequestView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [grant, setGrant] = useState<{ approvalGrantId: string } | null>(null);
  const [decision, setDecision] = useState<"approved" | "denied" | null>(null);
  const [executing, setExecuting] = useState(false);
  const [executeResult, setExecuteResult] = useState<ExecuteResponse | null>(null);

  useEffect(() => {
    if (!id) return;
    fetchApprovalRequest(id)
      .then(setRequest)
      .catch((err: unknown) => setError(err instanceof ApiError ? err.message : "Failed to load approval request."))
      .finally(() => setLoading(false));
  }, [id]);

  async function handleApprove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!id) return;
    setError(null);
    try {
      const approved = await approveRequest(id, reason || undefined);
      setGrant({ approvalGrantId: approved.approvalGrantId });
      setDecision("approved");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to approve.");
    }
  }

  async function handleDeny() {
    if (!id) return;
    setError(null);
    try {
      await denyRequest(id);
      setDecision("denied");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to deny.");
    }
  }

  async function handleExecute() {
    if (!request || !grant) return;
    setError(null);
    setExecuting(true);
    try {
      const idempotencyKey = newIdempotencyKey();
      let result: ExecuteResponse;

      switch (request.action) {
        case "deployment_retry":
          result = await executeDeploymentRetry({
            approvalGrantId: grant.approvalGrantId,
            idempotencyKey,
            deploymentId: str(request.parameters["deploymentId"]),
          });
          break;
        case "release_rollback":
          result = await executeReleaseRollback({
            approvalGrantId: grant.approvalGrantId,
            idempotencyKey,
            environment: request.environment,
            releaseId: str(request.parameters["releaseId"]),
          });
          break;
        case "incident_creation": {
          const deploymentId = optionalStr(request.parameters["deploymentId"]);
          result = await executeIncidentCreation({
            approvalGrantId: grant.approvalGrantId,
            idempotencyKey,
            environment: request.environment,
            title: str(request.parameters["title"]),
            severity: str(request.parameters["severity"]) as IncidentSeverity,
            ...(deploymentId !== undefined ? { deploymentId } : {}),
          });
          break;
        }
      }

      setExecuteResult(result);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to execute.");
    } finally {
      setExecuting(false);
    }
  }

  if (loading) return <p className="loading">Loading…</p>;
  if (!request) return <Alert tone="error">{error ?? "Approval request not found."}</Alert>;

  const reasonRequired = request.riskCategory === "write_high";
  const effectiveStatus = decision ?? request.status;
  const executed = executeResult !== null;

  const steps: Step[] = [
    { label: "Proposed", state: "done" },
    { label: "Human review", state: effectiveStatus === "pending" ? "current" : "done" },
    {
      label: "Server-bound execution",
      state: executed ? "done" : effectiveStatus === "approved" ? "current" : "todo",
    },
    { label: "Audit", state: executed ? "current" : "todo" },
  ];

  return (
    <section>
      <h1>{ACTION_LABELS[request.action] ?? request.action}</h1>
      <p className="page-intro">
        This action has been <strong>proposed</strong> but not performed. Nothing changes until a human with the
        required permission approves it, and approval binds to exactly the values shown below.
      </p>

      <Stepper steps={steps} />

      {error ? <Alert tone="error">{error}</Alert> : null}

      <div className="card">
        <div className="spread">
          <h2>What the server will do</h2>
          <span className="row">
            <RiskBadge risk={request.riskCategory} />
            <StatusBadge status={effectiveStatus} />
          </span>
        </div>
        <p className="hint">
          Derived by the server from its own data when the action was proposed — the requester cannot influence these
          values. Expires <Timestamp value={request.expiresAt} />.
        </p>
        <ImpactPreviewCard preview={request.impactPreview} />
        <Explainer question="Why does the server compute this instead of the caller sending it?">
          <p>
            If the caller supplied the summary you are reading, then a manipulated agent could describe a production
            rollback as a harmless staging retry and you would approve exactly what it wrote. The preview is therefore
            re-derived from the database on every proposal and never reused, so what you are shown is what the server
            actually knows — not what anyone asked it to display.
          </p>
          <p>
            Where a value genuinely does come from the requester — an incident title, for instance — it is marked as
            such rather than presented alongside verified facts as though it carried the same weight.
          </p>
        </Explainer>
      </div>

      {effectiveStatus === "pending" ? (
        <div className="card">
          <h2>Your decision</h2>
          <p className="hint">
            Approving issues a <strong>single-use grant</strong> bound by SHA-256 to this exact action, environment,
            target, and parameters. If any of them differ at execution time, the server refuses — an approval cannot be
            redirected onto a different action.
          </p>
          <p className="hash">binding hash {request.parameterHash}</p>
          <Explainer question="What does that hash actually protect against?">
            <p>
              It is a SHA-256 digest over the action, environment, target, and parameters as they stand right now. It
              is stored with the approval, then recomputed at execution time from the request being executed and
              compared.
            </p>
            <p>
              That closes the confused-deputy problem: a grant is not a token meaning &ldquo;this person approved
              something,&rdquo; it is proof they approved <em>this exact thing</em>. Swapping the target after approval
              produces a different digest and the write is refused.
            </p>
          </Explainer>

          <form onSubmit={(event) => void handleApprove(event)}>
            {reasonRequired ? (
              <label>
                Reason (required for high-risk actions)
                <input
                  type="text"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  required
                  minLength={1}
                  placeholder="Why is this change justified?"
                />
              </label>
            ) : null}
            <div className="row">
              <ScopeGatedButton requiredScope={request.requiredScope} type="submit">
                Approve
              </ScopeGatedButton>
              <ScopeGatedButton requiredScope={request.requiredScope} className="btn-danger" type="button" onClick={() => void handleDeny()}>
                Deny
              </ScopeGatedButton>
            </div>
          </form>
        </div>
      ) : null}

      {effectiveStatus === "approved" && grant ? (
        <div className="card">
          <h2>Execute</h2>
          {executeResult ? (
            <>
              <Alert tone="success">Executed once. The grant is now consumed and cannot be replayed.</Alert>
              <dl className="fields">
                {Object.entries(executeResult.result).map(([key, value]) => (
                  <div key={key} style={{ display: "contents" }}>
                    <dt>{key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase())}</dt>
                    <dd>
                      {typeof value === "string" && value.length > 20 ? <ShortId value={value} /> : String(value)}
                    </dd>
                  </div>
                ))}
              </dl>
              <EnforcementSummary
                controls={[
                  { label: "Session", detail: "Identity taken from the server-side session, never from the request body." },
                  {
                    label: `Scope ${request.requiredScope}`,
                    detail: "Re-checked against your current permissions at execution, not inherited from the approval.",
                  },
                  { label: "Binding hash", detail: "Recomputed and matched, proving nothing changed since you approved." },
                  { label: "Single-use grant", detail: "Consumed atomically — the same approval cannot be replayed." },
                  { label: "Resource state", detail: "Re-validated, in case it changed between approval and execution." },
                  { label: "Audit trail", detail: "Every step above appended under one correlation ID, immutably." },
                ]}
              />
              <p style={{ marginTop: "0.75rem" }}>
                <Link to={`/audit?correlationId=${encodeURIComponent(executeResult.correlationId)}`}>
                  View the full audit trace →
                </Link>
              </p>
            </>
          ) : (
            <>
              <p className="hint">
                Approved. The grant is valid until <Timestamp value={request.expiresAt} /> and can be used exactly once.
              </p>
              <ScopeGatedButton requiredScope={request.requiredScope} disabled={executing} onClick={() => void handleExecute()}>
                {executing ? "Executing…" : "Execute now"}
              </ScopeGatedButton>
            </>
          )}
        </div>
      ) : null}

      {effectiveStatus === "denied" ? <Alert tone="info">This request was denied. No change was made.</Alert> : null}
      {effectiveStatus === "expired" ? (
        <Alert tone="info">
          This request expired before it was approved. Propose the action again to get a freshly-derived impact preview.
        </Alert>
      ) : null}
    </section>
  );
}
