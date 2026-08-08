import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { Environment } from "sentinel-core";
import { fetchFailedDeployments, prepareDeploymentRetry, ApiError } from "../lib/api.js";
import { ScopeGatedButton } from "../components/ScopeGatedButton.js";
import { Alert, Badge, Timestamp } from "../components/ui.js";
import { Explainer } from "../components/Explainer.js";

interface FailedDeploymentRow {
  readonly id: string;
  readonly environment: Environment;
  readonly releaseVersion: string;
  readonly failedAt: number;
}

export function DeploymentsPage() {
  const [deployments, setDeployments] = useState<FailedDeploymentRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  useEffect(() => {
    fetchFailedDeployments()
      .then((response) => setDeployments(response.data.deployments))
      .catch((err: unknown) => setError(err instanceof ApiError ? err.message : "Failed to load deployments."))
      .finally(() => setLoading(false));
  }, []);

  async function handleRetry(deploymentId: string) {
    setError(null);
    try {
      const prepared = await prepareDeploymentRetry(deploymentId);
      void navigate(`/approvals/${prepared.approvalRequestId}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to prepare retry.");
    }
  }

  if (loading) return <p className="loading">Loading…</p>;

  return (
    <section>
      <h1>Failed deployments</h1>
      <p className="page-intro">
        Retrying does not re-run anything immediately. It proposes the retry, and the server computes what would happen
        for a human to review first.
      </p>

      {error ? <Alert tone="error">{error}</Alert> : null}

      <Explainer question="Why does this only propose the retry?">
        <p>
          Because the same endpoint is reachable by an AI agent, and an agent&apos;s judgement is not something the
          server is willing to treat as authorization. Pressing this validates the request, checks your permissions,
          confirms the deployment is still the most recent failed attempt, and produces a preview for a human to read —
          then stops.
        </p>
        <p>
          The retry itself needs an approval that only a person can create. That split is the entire design: an agent
          can ask for anything, and asking is harmless.
        </p>
      </Explainer>

      <div className="card">
        {deployments.length === 0 ? (
          <p className="empty">No failed deployments.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Environment</th>
                  <th>Release</th>
                  <th>Failed</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {deployments.map((deployment) => (
                  <tr key={deployment.id}>
                    <td>
                      <Badge tone={deployment.environment === "production" ? "deny" : "neutral"}>
                        {deployment.environment}
                      </Badge>
                    </td>
                    <td>
                      <strong>{deployment.releaseVersion}</strong>
                    </td>
                    <td>
                      <Timestamp value={deployment.failedAt} />
                    </td>
                    <td>
                      <ScopeGatedButton requiredScope="deployment:retry" onClick={() => void handleRetry(deployment.id)}>
                        Propose retry
                      </ScopeGatedButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
