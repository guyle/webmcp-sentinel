import type { Scope } from "../domain/scope.js";
import type { PolicyDecision } from "./policy-decision.js";

/**
 * The one place "does this scope set include what's required" is decided.
 * Pure and framework-free so it's directly unit-testable; apps/server is
 * still the only place a decision made here is actually enforced.
 */
export function authorizeScope(scopes: readonly Scope[], required: Scope): PolicyDecision {
  return scopes.includes(required) ? { allowed: true } : { allowed: false, reasonCode: "INSUFFICIENT_SCOPE" };
}
