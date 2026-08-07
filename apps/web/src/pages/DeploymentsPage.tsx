import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { Environment } from "sentinel-core";
import { fetchFailedDeployments, prepareDeploymentRetry, ApiError } from "../lib/api.js";
import { ScopeGatedButton } from "../components/ScopeGatedButton.js";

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

  if (loading) return <p>Loading...</p>;

  return (
    <section>
      <h1>Failed deployments</h1>
      {error ? <p role="alert">{error}</p> : null}
      {deployments.length === 0 ? (
        <p>No failed deployments.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Environment</th>
              <th>Release</th>
              <th>Failed at</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {deployments.map((deployment) => (
              <tr key={deployment.id}>
                <td>{deployment.environment}</td>
                <td>{deployment.releaseVersion}</td>
                <td>{new Date(deployment.failedAt).toISOString()}</td>
                <td>
                  <ScopeGatedButton requiredScope="deployment:retry" onClick={() => void handleRetry(deployment.id)}>
                    Retry
                  </ScopeGatedButton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
