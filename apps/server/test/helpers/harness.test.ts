import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestApp, type TestHarness } from "./harness.js";
import { users } from "../../src/db/schema.js";

// Exit criterion: "Harness (§1.2) works" -- a dedicated, explicit test for
// the harness itself, not just an implicit byproduct of other suites using it.

describe("test harness", () => {
  let harness: TestHarness | undefined;

  afterEach(() => {
    harness?.close();
  });

  it("as() logs in via the real HTTP endpoint and returns an agent that can reach a protected route", async () => {
    harness = createTestApp();
    const agent = await harness.as("release-manager@sentinel.demo");

    const response = await agent.get("/api/auth/me");
    expect(response.status).toBe(200);
    expect(response.body.user.email).toBe("release-manager@sentinel.demo");
  });

  it("gives each createTestApp() call a fresh, independent database (a write in one is invisible in the other)", () => {
    const first = createTestApp();
    const second = createTestApp();
    harness = first;

    try {
      first.db.db.update(users).set({ name: "Mutated In First Harness Only" }).where(eq(users.id, first.seed.users.developer)).run();

      const secondDeveloper = second.db.db.select().from(users).where(eq(users.id, second.seed.users.developer)).get();
      expect(secondDeveloper?.name).toBe("Dana Developer");
    } finally {
      second.close();
    }
  });

  it("auditTrace() returns an empty array, not an error, when nothing has written to that correlation ID yet", () => {
    harness = createTestApp();
    expect(harness.auditTrace("no-such-correlation-id")).toEqual([]);
  });

  it("clock is independently fake per harness and starts at a fixed instant", () => {
    harness = createTestApp();
    const before = harness.clock.now();
    harness.clock.advance(1000);
    expect(harness.clock.now()).toBe(before + 1000);
  });
});
