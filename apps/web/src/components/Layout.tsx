import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth-context.js";
import { useRegisterAgentTools } from "../webmcp/use-register-agent-tools.js";
import { AgentConsole } from "./AgentConsole.js";
import { WebMcpStatus } from "./WebMcpStatus.js";
import { Badge } from "./ui.js";

export function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  useRegisterAgentTools(user !== null);

  async function handleLogout() {
    try {
      await logout();
    } finally {
      void navigate("/login");
    }
  }

  return (
    <>
      <header className="app-header">
        <span className="brand">
          WebMCP <span>Sentinel</span>
        </span>
        <nav className="app-nav">
          <NavLink to="/" end>
            Dashboard
          </NavLink>
          <NavLink to="/deployments">Deployments</NavLink>
          <NavLink to="/incidents">Incidents</NavLink>
          <NavLink to="/audit">Audit</NavLink>
          <NavLink to="/demos" className="nav-learn">What is this?</NavLink>
        </nav>
        <WebMcpStatus />
        {user ? (
          <div className="identity">
            <span className="identity-name">{user.name}</span>
            <span className="scopes">
              {user.scopes.map((scope) => (
                <Badge key={scope} tone="trusted" mono>
                  {scope}
                </Badge>
              ))}
            </span>
            <button type="button" onClick={() => void handleLogout()}>
              Log out
            </button>
          </div>
        ) : null}
      </header>
      <main className="app-main">
        <Outlet />
      </main>
      <AgentConsole />
    </>
  );
}
