import { describe, expect, it } from "vitest";
import { authorizeScope } from "../../src/policy/authorize.js";

describe("authorizeScope", () => {
  it("allows when the scope is present", () => {
    expect(authorizeScope(["release:read", "deployment:retry"], "release:read")).toEqual({ allowed: true });
  });

  it("denies with INSUFFICIENT_SCOPE when the scope is absent", () => {
    expect(authorizeScope(["release:read"], "production:rollback")).toEqual({
      allowed: false,
      reasonCode: "INSUFFICIENT_SCOPE",
    });
  });

  it("denies when the scope set is empty", () => {
    expect(authorizeScope([], "release:read")).toEqual({ allowed: false, reasonCode: "INSUFFICIENT_SCOPE" });
  });
});
