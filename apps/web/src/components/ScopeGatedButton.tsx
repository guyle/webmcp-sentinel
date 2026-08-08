import type { ButtonHTMLAttributes } from "react";
import { useAuth } from "../lib/auth-context.js";

interface ScopeGatedButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly requiredScope: string;
}

/**
 * Disabled, never hidden, for actions the current user lacks scope for --
 * per docs/adr/0001-architecture.md's "show but disable" decision. The
 * reason renders inline rather than only in a `title` tooltip: a tooltip
 * nobody hovers leaves the decision invisible, and seeing *why* a control is
 * unavailable is the point of showing it at all.
 *
 * This is UX only. The server re-checks the scope on every request and would
 * reject the action regardless of what this component renders.
 */
export function ScopeGatedButton({ requiredScope, disabled, children, className, ...rest }: ScopeGatedButtonProps) {
  const { hasScope } = useAuth();
  const allowed = hasScope(requiredScope);

  if (allowed) {
    return (
      <button {...rest} className={className ?? "btn-primary"} disabled={disabled}>
        {children}
      </button>
    );
  }

  return (
    <span className="gated">
      <button {...rest} className={className ?? "btn-primary"} disabled aria-disabled="true">
        {children}
      </button>
      <span className="gated-reason">🔒 requires {requiredScope}</span>
    </span>
  );
}
