import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { Environment } from "sentinel-core";
import { fetchReleaseStatus, fetchReleases, prepareReleaseRollback, ApiError } from "../lib/api.js";
import { ScopeGatedButton } from "../components/ScopeGatedButton.js";
import { Link } from "react-router-dom";
import { Alert, Badge, Timestamp } from "../components/ui.js";
import { Explainer } from "../components/Explainer.js";

/** `release_rollback` has no rule at all on development (see packages/sentinel-core/src/domain/risk.ts) -- the transition doesn't exist, so there is no scope that could authorize it. */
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

  if (loading) return <p className="loading">Loading…</p>;

  return (
    <section>
      <h1>Release status</h1>
      <p className="page-intro">
        Which release is live in each environment, derived from deployment history rather than stored. Rolling back
        doesn&apos;t happen here — it creates a proposal that a human must review and approve.
      </p>

      <div className="alert alert-info">
        New here? <Link to="/demos">Start with what this demo shows</Link> — eight scenarios, four of them attacks the
        server refuses, each explained by the risk it addresses.
      </div>

      {error ? <Alert tone="error">{error}</Alert> : null}

      <Explainer question="Why is rollback unavailable on development, and locked on production?">
        <p>
          They are refused for different reasons, and the distinction matters. On development the action has no rule at
          all — there is no such thing as a development rollback in this domain, so there is no permission that could
          grant it. On production the action exists but requires the <code className="mono">production:rollback</code>
          {" "}permission, which not every persona holds.
        </p>
        <p>
          Controls you cannot use are shown disabled with the reason, rather than hidden, so the permission model is
          visible instead of implied. The server enforces both cases independently of what this page renders.
        </p>
      </Explainer>

      <div className="card">
        <div className="table-wrap">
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
                    <td>
                      <Badge tone={row.environment === "production" ? "deny" : "neutral"}>{row.environment}</Badge>
                    </td>
                    <td>{row.activeRelease ? <strong>{row.activeRelease.version}</strong> : <span className="hint">none</span>}</td>
                    <td>{row.activeSince ? <Timestamp value={row.activeSince} /> : <span className="hint">—</span>}</td>
                    <td>
                      {rollbackScope ? (
                        <div className="row">
                          <select
                            aria-label={`Rollback target for ${row.environment}`}
                            style={{ width: "auto", marginTop: 0 }}
                            value={selectedRelease[row.environment] ?? ""}
                            onChange={(event) =>
                              setSelectedRelease((prev) => ({ ...prev, [row.environment]: event.target.value }))
                            }
                          >
                            <option value="">Select a release…</option>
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
                            Propose rollback
                          </ScopeGatedButton>
                        </div>
                      ) : (
                        <span className="hint">Not available on {row.environment}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
