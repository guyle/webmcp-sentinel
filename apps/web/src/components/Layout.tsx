import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth-context.js";
import { useRegisterAgentTools } from "../webmcp/use-register-agent-tools.js";
import { AgentConsole } from "./AgentConsole.js";

export function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  useRegisterAgentTools(user !== null);

  async function handleLogout() {
    await logout();
    void navigate("/login");
  }

  return (
    <div>
      <header>
        <nav>
          <NavLink to="/">Dashboard</NavLink>
          <NavLink to="/deployments">Deployments</NavLink>
          <NavLink to="/incidents">Incidents</NavLink>
          <NavLink to="/audit">Audit</NavLink>
        </nav>
        {user ? (
          <div>
            <span>
              {user.name} ({user.scopes.join(", ")})
            </span>
            <button type="button" onClick={() => void handleLogout()}>
              Log out
            </button>
          </div>
        ) : null}
      </header>
      <main>
        <Outlet />
      </main>
      <AgentConsole />
    </div>
  );
}
