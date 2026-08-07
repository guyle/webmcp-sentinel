import type { ButtonHTMLAttributes } from "react";
import { useAuth } from "../lib/auth-context.js";

interface ScopeGatedButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly requiredScope: string;
}

/**
 * Disabled, never hidden, for actions the current user lacks scope for --
 * per docs/adr/0001-architecture.md's "show but disable" decision. This is
 * UX polish only: the server re-checks the scope regardless (see Phase 5-7's
 * authorization_decision events), so a disabled button here is never the
 * reason an action is actually blocked.
 */
export function ScopeGatedButton({ requiredScope, disabled, title, children, ...rest }: ScopeGatedButtonProps) {
  const { hasScope } = useAuth();
  const allowed = hasScope(requiredScope);

  return (
    <button
      {...rest}
      disabled={disabled || !allowed}
      title={allowed ? title : `Requires the ${requiredScope} permission`}
      aria-disabled={disabled || !allowed}
    >
      {children}
    </button>
  );
}
