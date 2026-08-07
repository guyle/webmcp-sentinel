import { describe, expect, it } from "vitest";
import { computeBindingHash, type BindingInput } from "../../src/approval/binding-hash.js";

const base: BindingInput = {
  action: "deployment_retry",
  environment: "staging",
  targetId: "deployment-1",
  parameters: { releaseId: "release-1" },
};

describe("computeBindingHash", () => {
  it("is deterministic for identical input", () => {
    expect(computeBindingHash(base)).toBe(computeBindingHash({ ...base }));
  });

  it("produces a 64-character lowercase hex SHA-256 digest", () => {
    expect(computeBindingHash(base)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("differs when the target changes (target substitution)", () => {
    const substituted: BindingInput = { ...base, targetId: "deployment-2" };
    expect(computeBindingHash(base)).not.toBe(computeBindingHash(substituted));
  });

  it("differs when a parameter changes (parameter substitution)", () => {
    const substituted: BindingInput = { ...base, parameters: { releaseId: "release-2" } };
    expect(computeBindingHash(base)).not.toBe(computeBindingHash(substituted));
  });

  it("differs when a parameter is added", () => {
    const withExtra: BindingInput = { ...base, parameters: { ...base.parameters, force: true } };
    expect(computeBindingHash(base)).not.toBe(computeBindingHash(withExtra));
  });

  it("differs when the environment changes", () => {
    const substituted: BindingInput = { ...base, environment: "production" };
    expect(computeBindingHash(base)).not.toBe(computeBindingHash(substituted));
  });

  it("differs when the action changes (staging retry vs. production rollback)", () => {
    const rollback: BindingInput = {
      action: "release_rollback",
      environment: "production",
      targetId: base.targetId,
      parameters: base.parameters,
    };
    expect(computeBindingHash(base)).not.toBe(computeBindingHash(rollback));
  });

  it("is insensitive to parameter key order", () => {
    const multiKey: BindingInput = { ...base, parameters: { releaseId: "release-1", force: true } };
    const reordered: BindingInput = { ...base, parameters: { force: true, releaseId: "release-1" } };
    expect(computeBindingHash(multiKey)).toBe(computeBindingHash(reordered));
  });
});
