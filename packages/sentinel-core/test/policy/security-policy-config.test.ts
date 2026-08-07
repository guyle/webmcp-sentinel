import { describe, expect, it } from "vitest";
import { DEFAULT_SECURITY_POLICY_CONFIG, loadSecurityPolicyConfig } from "../../src/policy/security-policy-config.js";

describe("loadSecurityPolicyConfig", () => {
  it("falls back to defaults for an empty env", () => {
    expect(loadSecurityPolicyConfig({})).toEqual(DEFAULT_SECURITY_POLICY_CONFIG);
  });

  it("ignores unrelated env vars instead of rejecting them", () => {
    expect(loadSecurityPolicyConfig({ PATH: "/usr/bin", HOME: "/home/guy" })).toEqual(
      DEFAULT_SECURITY_POLICY_CONFIG,
    );
  });

  it("applies an idempotency replay policy override", () => {
    expect(loadSecurityPolicyConfig({ IDEMPOTENCY_REPLAY_POLICY: "reject" }).idempotencyReplayPolicy).toBe(
      "reject",
    );
  });

  it("rejects an invalid idempotency replay policy value", () => {
    expect(() => loadSecurityPolicyConfig({ IDEMPOTENCY_REPLAY_POLICY: "sometimes" })).toThrow();
  });

  it("applies expiry overrides, coercing numeric strings", () => {
    const config = loadSecurityPolicyConfig({
      APPROVAL_REQUEST_EXPIRY_MS: "600000",
      APPROVAL_GRANT_EXPIRY_MS: "120000",
    });

    expect(config.approvalRequestExpiryMs).toBe(600_000);
    expect(config.approvalGrantExpiryMs).toBe(120_000);
  });

  it("rejects a non-positive expiry override", () => {
    expect(() => loadSecurityPolicyConfig({ APPROVAL_GRANT_EXPIRY_MS: "0" })).toThrow();
    expect(() => loadSecurityPolicyConfig({ APPROVAL_GRANT_EXPIRY_MS: "-1" })).toThrow();
  });

  it("defaults to a 15 minute approval request expiry and a 5 minute grant expiry", () => {
    expect(DEFAULT_SECURITY_POLICY_CONFIG.approvalRequestExpiryMs).toBe(15 * 60 * 1000);
    expect(DEFAULT_SECURITY_POLICY_CONFIG.approvalGrantExpiryMs).toBe(5 * 60 * 1000);
  });
});
