import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { fetchCurrentUser, login as apiLogin, logout as apiLogout, type CurrentUser } from "./api.js";

interface AuthContextValue {
  readonly user: CurrentUser | null;
  readonly loading: boolean;
  readonly login: (email: string, password: string) => Promise<void>;
  readonly logout: () => Promise<void>;
  readonly hasScope: (scope: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchCurrentUser()
      .then((response) => setUser(response.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    await apiLogin(email, password);
    const response = await fetchCurrentUser();
    setUser(response.user);
  }, []);

  const logout = useCallback(async () => {
    // Local state is cleared even if the call fails. The user asked to leave,
    // and the alternative -- staying "signed in" client-side against a
    // session that may already be gone server-side -- is both confusing and
    // the worse security posture of the two. A session that outlives this
    // still expires on its own.
    try {
      await apiLogout();
    } finally {
      setUser(null);
    }
  }, []);

  const hasScope = useCallback((scope: string) => user?.scopes.includes(scope) ?? false, [user]);

  const value = useMemo(() => ({ user, loading, login, logout, hasScope }), [user, loading, login, logout, hasScope]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
