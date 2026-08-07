import { z } from "zod";
import type { Environment } from "./environment.js";
import type { WriteAction } from "./action.js";
import type { Scope } from "./scope.js";

export const RISK_CATEGORIES = ["read", "write_low", "write_high"] as const;

export const RiskCategorySchema = z.enum(RISK_CATEGORIES);

export type RiskCategory = z.infer<typeof RiskCategorySchema>;

export interface ActionEnvironmentRule {
  readonly riskCategory: RiskCategory;
  readonly requiredScope: Scope;
}

type RuleTable = Readonly<Record<WriteAction, Readonly<Record<Environment, ActionEnvironmentRule | null>>>>;

/**
 * The fixed lookup table risk category and required scope are derived from.
 * `null` means the (action, environment) pair has no valid rule at all — not
 * "denied for lack of scope" but "this transition does not exist" (e.g. there
 * is no `development:rollback` scope; rollback is simply not offered there).
 */
const ACTION_ENVIRONMENT_RULES: RuleTable = {
  deployment_retry: {
    development: { riskCategory: "write_low", requiredScope: "deployment:retry" },
    staging: { riskCategory: "write_low", requiredScope: "deployment:retry" },
    production: { riskCategory: "write_low", requiredScope: "deployment:retry" },
  },
  incident_creation: {
    development: { riskCategory: "write_low", requiredScope: "incident:create" },
    staging: { riskCategory: "write_low", requiredScope: "incident:create" },
    production: { riskCategory: "write_low", requiredScope: "incident:create" },
  },
  release_rollback: {
    development: null,
    staging: { riskCategory: "write_low", requiredScope: "staging:rollback" },
    production: { riskCategory: "write_high", requiredScope: "production:rollback" },
  },
};

export function getActionRule(action: WriteAction, environment: Environment): ActionEnvironmentRule | null {
  return ACTION_ENVIRONMENT_RULES[action][environment];
}
