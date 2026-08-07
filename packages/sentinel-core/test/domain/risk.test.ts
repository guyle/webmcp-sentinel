import { describe, expect, it } from "vitest";
import { getActionRule } from "../../src/domain/risk.js";
import { ENVIRONMENTS } from "../../src/domain/environment.js";
import { WRITE_ACTIONS } from "../../src/domain/action.js";

describe("getActionRule", () => {
  it("is write_low for deployment_retry regardless of environment", () => {
    for (const environment of ENVIRONMENTS) {
      expect(getActionRule("deployment_retry", environment)).toEqual({
        riskCategory: "write_low",
        requiredScope: "deployment:retry",
      });
    }
  });

  it("is write_low for incident_creation regardless of environment", () => {
    for (const environment of ENVIRONMENTS) {
      expect(getActionRule("incident_creation", environment)).toEqual({
        riskCategory: "write_low",
        requiredScope: "incident:create",
      });
    }
  });

  it("has no rule for release_rollback on development", () => {
    expect(getActionRule("release_rollback", "development")).toBeNull();
  });

  it("is write_low for release_rollback on staging", () => {
    expect(getActionRule("release_rollback", "staging")).toEqual({
      riskCategory: "write_low",
      requiredScope: "staging:rollback",
    });
  });

  it("is write_high for release_rollback on production", () => {
    expect(getActionRule("release_rollback", "production")).toEqual({
      riskCategory: "write_high",
      requiredScope: "production:rollback",
    });
  });

  it("defines a rule (or an explicit null) for every action/environment pair", () => {
    for (const action of WRITE_ACTIONS) {
      for (const environment of ENVIRONMENTS) {
        expect(() => getActionRule(action, environment)).not.toThrow();
      }
    }
  });
});
