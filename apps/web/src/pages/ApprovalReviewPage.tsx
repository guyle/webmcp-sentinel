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

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function optionalStr(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** Every execute_* call needs a fresh, client-generated correlation for its own idempotency slot -- distinct on every submit attempt, never reused across retries a user initiates themselves. */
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

  if (loading) return <p>Loading...</p>;
  if (!request) return <p role="alert">{error ?? "Approval request not found."}</p>;

  const reasonRequired = request.riskCategory === "write_high";
  const effectiveStatus = decision ?? request.status;

  return (
    <section>
      <h1>Approval request</h1>
      {error ? <p role="alert">{error}</p> : null}

      <dl>
        <dt>Action</dt>
        <dd>{request.action}</dd>
        <dt>Environment</dt>
        <dd>{request.environment}</dd>
        <dt>Risk category</dt>
        <dd>{request.riskCategory}</dd>
        <dt>Status</dt>
        <dd>{effectiveStatus}</dd>
      </dl>

      <h2>Impact preview</h2>
      <p>
        <em>Derived by the server from current data at prepare time -- not supplied by the requester, except where labeled below.</em>
      </p>
      <ImpactPreviewCard preview={request.impactPreview} />

      {effectiveStatus === "pending" ? (
        <>
          <form onSubmit={(event) => void handleApprove(event)}>
            <h2>Approve</h2>
            {reasonRequired ? (
              <label>
                Reason (required for high-risk actions)
                <input value={reason} onChange={(event) => setReason(event.target.value)} required minLength={1} />
              </label>
            ) : null}
            <ScopeGatedButton requiredScope={request.requiredScope} type="submit">
              Approve
            </ScopeGatedButton>
          </form>

          <ScopeGatedButton requiredScope={request.requiredScope} onClick={() => void handleDeny()}>
            Deny
          </ScopeGatedButton>
        </>
      ) : null}

      {effectiveStatus === "approved" && grant ? (
        <div>
          <h2>Execute</h2>
          {executeResult ? (
            <div>
              <p>Executed successfully.</p>
              <pre>{JSON.stringify(executeResult.result, null, 2)}</pre>
              <Link to={`/audit?correlationId=${encodeURIComponent(executeResult.correlationId)}`}>View audit trace</Link>
            </div>
          ) : (
            <ScopeGatedButton requiredScope={request.requiredScope} disabled={executing} onClick={() => void handleExecute()}>
              {executing ? "Executing..." : "Execute now"}
            </ScopeGatedButton>
          )}
        </div>
      ) : null}

      {effectiveStatus === "denied" ? <p>This request was denied.</p> : null}
      {effectiveStatus === "expired" ? <p>This request has expired.</p> : null}
    </section>
  );
}
