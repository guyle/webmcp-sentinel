import { useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth-context.js";
import { ApiError } from "../lib/api.js";
import { Alert, Badge } from "../components/ui.js";

/**
 * Doubles as the demo's table of contents. The seeded personas differ only
 * in scope, and which scopes a persona lacks is what makes the denial demos
 * legible -- so each is presented with both what it can and cannot do,
 * rather than leaving a visitor to guess credentials from the README.
 */
const PERSONAS = [
  {
    email: "release-manager@sentinel.demo",
    name: "Riley Release-Manager",
    role: "Retries deployments, reports incidents, rolls back staging.",
    scopes: ["release:read", "deployment:retry", "incident:create", "staging:rollback"],
    cannot: "Cannot roll back production",
  },
  {
    email: "approver@sentinel.demo",
    name: "Alex Approver",
    role: "Reviews and approves production rollbacks.",
    scopes: ["release:read", "production:rollback"],
    cannot: "Cannot retry deployments or open incidents",
  },
  {
    email: "dev@sentinel.demo",
    name: "Dana Developer",
    role: "Read-only access to releases, deployments, and incidents.",
    scopes: ["release:read"],
    cannot: "Cannot perform any write action",
  },
] as const;

const DEMO_PASSWORD = "sentinel-demo-2026";

export function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  if (user) {
    const redirectTo = (location.state as { from?: string } | null)?.from ?? "/";
    return <Navigate to={redirectTo} replace />;
  }

  async function signIn(email: string) {
    setError(null);
    setPending(email);
    try {
      await login(email, DEMO_PASSWORD);
      void navigate("/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Login failed.");
    } finally {
      setPending(null);
    }
  }

  return (
    <main className="login-shell">
      <div className="login-card">
        <h1>WebMCP Sentinel</h1>
        <p className="login-tagline">
          A demo release-operations app where AI agents can <strong>propose</strong> actions but only the server can
          authorize them and only a human can approve them. Pick a persona to see how the same action succeeds or is
          refused depending on who is asking.
        </p>

        {error ? <Alert tone="error">{error}</Alert> : null}

        <div className="persona-grid">
          {PERSONAS.map((persona) => (
            <button
              key={persona.email}
              type="button"
              className="card persona"
              disabled={pending !== null}
              onClick={() => void signIn(persona.email)}
            >
              <span className="persona-name">{pending === persona.email ? "Signing in…" : persona.name}</span>
              <span className="persona-role">{persona.role}</span>
              <span className="scopes">
                {persona.scopes.map((scope) => (
                  <Badge key={scope} tone="trusted" mono>
                    {scope}
                  </Badge>
                ))}
              </span>
              <span className="persona-cant">✕ {persona.cannot}</span>
            </button>
          ))}
        </div>

        <p className="hint" style={{ marginTop: "1rem" }}>
          All personas share the demo password <code className="mono">{DEMO_PASSWORD}</code>. Scopes are enforced
          server-side on every request — the buttons this UI disables are a convenience, never the control.
        </p>
      </div>
    </main>
  );
}
