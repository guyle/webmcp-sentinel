import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { Environment } from "sentinel-core";
import { fetchReleaseStatus, fetchReleases, prepareReleaseRollback, ApiError } from "../lib/api.js";
import { ScopeGatedButton } from "../components/ScopeGatedButton.js";

const ROLLBACK_SCOPE_BY_ENVIRONMENT: Partial<Record<Environment, string>> = {
  staging: "staging:rollback",
  production: "production:rollback",
};

interface EnvironmentRow {
  readonly environment: Environment;
  readonly activeRelease: { readonly id: string; readonly version: string } | null;
  readonly activeSince: number | null;
}

interface ReleaseOption {
  readonly id: string;
  readonly version: string;
}

export function DashboardPage() {
  const [environments, setEnvironments] = useState<EnvironmentRow[]>([]);
  const [releases, setReleases] = useState<ReleaseOption[]>([]);
  const [selectedRelease, setSelectedRelease] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  useEffect(() => {
    Promise.all([fetchReleaseStatus(), fetchReleases()])
      .then(([statusResponse, releasesResponse]) => {
        setEnvironments(statusResponse.data.environments);
        setReleases(releasesResponse.releases);
      })
      .catch((err: unknown) => setError(err instanceof ApiError ? err.message : "Failed to load release status."))
      .finally(() => setLoading(false));
  }, []);

  async function handleRollback(environment: Environment) {
    const releaseId = selectedRelease[environment];
    if (!releaseId) return;

    setError(null);
    try {
      const prepared = await prepareReleaseRollback(environment, releaseId);
      void navigate(`/approvals/${prepared.approvalRequestId}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to prepare rollback.");
    }
  }

  if (loading) return <p>Loading...</p>;

  return (
    <section>
      <h1>Release status</h1>
      {error ? <p role="alert">{error}</p> : null}
      <table>
        <thead>
          <tr>
            <th>Environment</th>
            <th>Active release</th>
            <th>Active since</th>
            <th>Roll back to</th>
          </tr>
        </thead>
        <tbody>
          {environments.map((row) => {
            const rollbackScope = ROLLBACK_SCOPE_BY_ENVIRONMENT[row.environment];
            const candidates = releases.filter((release) => release.id !== row.activeRelease?.id);

            return (
              <tr key={row.environment}>
                <td>{row.environment}</td>
                <td>{row.activeRelease ? row.activeRelease.version : "(none)"}</td>
                <td>{row.activeSince ? new Date(row.activeSince).toISOString() : "-"}</td>
                <td>
                  {rollbackScope ? (
                    <>
                      <select
                        value={selectedRelease[row.environment] ?? ""}
                        onChange={(event) =>
                          setSelectedRelease((prev) => ({ ...prev, [row.environment]: event.target.value }))
                        }
                      >
                        <option value="">Select a release...</option>
                        {candidates.map((release) => (
                          <option key={release.id} value={release.id}>
                            {release.version}
                          </option>
                        ))}
                      </select>
                      <ScopeGatedButton
                        requiredScope={rollbackScope}
                        disabled={!selectedRelease[row.environment]}
                        onClick={() => void handleRollback(row.environment)}
                      >
                        Roll back
                      </ScopeGatedButton>
                    </>
                  ) : (
                    <span>Not available for {row.environment}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
