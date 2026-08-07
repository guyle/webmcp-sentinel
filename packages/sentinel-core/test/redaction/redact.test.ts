import { describe, expect, it } from "vitest";
import { redact } from "../../src/redaction/redact.js";

describe("redact", () => {
  it("replaces denylisted fields with a marker and drops the original value", () => {
    const input = { username: "guy", password: "hunter2" };
    const result = redact(input) as Record<string, unknown>;

    expect(result["password"]).toBe("[REDACTED]");
    expect(JSON.stringify(result)).not.toContain("hunter2");
  });

  it("matches denylisted field names case-insensitively", () => {
    const input = { Password: "a", SESSIONTOKEN: "b", ApiKey: "c" };
    const result = redact(input) as Record<string, unknown>;

    expect(result["Password"]).toBe("[REDACTED]");
    expect(result["SESSIONTOKEN"]).toBe("[REDACTED]");
    expect(result["ApiKey"]).toBe("[REDACTED]");
  });

  it("leaves non-denylisted fields untouched", () => {
    const input = { releaseId: "release-1", version: "v1.4.2" };
    expect(redact(input)).toEqual(input);
  });

  it("redacts denylisted fields at any nesting depth", () => {
    const input = { user: { profile: { secret: "s3cr3t" } } };
    const result = redact(input) as { user: { profile: { secret: string } } };

    expect(result.user.profile.secret).toBe("[REDACTED]");
  });

  it("redacts denylisted fields inside arrays of objects", () => {
    const input = { users: [{ token: "t1" }, { token: "t2" }] };
    const result = redact(input) as { users: Array<{ token: string }> };

    expect(result.users[0]?.token).toBe("[REDACTED]");
    expect(result.users[1]?.token).toBe("[REDACTED]");
  });

  it("does not redact within the value of a denylisted field (it is fully replaced, not recursed into)", () => {
    const input = { cookie: { sessionId: "abc" } };
    const result = redact(input) as Record<string, unknown>;

    expect(result["cookie"]).toBe("[REDACTED]");
  });

  it("accepts a custom denylist", () => {
    const input = { customSecretField: "x", password: "y" };
    const result = redact(input, new Set(["customsecretfield"])) as Record<string, unknown>;

    expect(result["customSecretField"]).toBe("[REDACTED]");
    expect(result["password"]).toBe("y");
  });

  it("passes primitives and null through unchanged", () => {
    expect(redact("plain string")).toBe("plain string");
    expect(redact(42)).toBe(42);
    expect(redact(null)).toBe(null);
    expect(redact(true)).toBe(true);
  });
});
