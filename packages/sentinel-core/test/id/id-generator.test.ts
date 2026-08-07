import { describe, expect, it } from "vitest";
import { SystemIdGenerator } from "../../src/id/id-generator.js";

describe("SystemIdGenerator", () => {
  const generator = new SystemIdGenerator();

  it("generates well-formed, unique UUIDs", () => {
    const a = generator.uuid();
    const b = generator.uuid();

    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });

  it("generates well-formed, unique correlation IDs", () => {
    const a = generator.correlationId();
    const b = generator.correlationId();

    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });

  it("generates unique, high-entropy hex grant tokens distinct in shape from a UUID", () => {
    const a = generator.grantToken();
    const b = generator.grantToken();

    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });

  it("generates unique, high-entropy hex session IDs", () => {
    const a = generator.sessionId();
    const b = generator.sessionId();

    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });
});
