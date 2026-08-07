import { afterEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, TRUSTED_ORIGIN, type TestHarness } from "../helpers/harness.js";
import { DEMO_PASSWORD } from "../../src/seed/seed-data.js";

// Exit criterion: "missing/foreign Origin or Sec-Fetch-Site rejected on
// writes" (docs/implementation-plan.md Phase 3). Login is used as the
// concrete write endpoint under test -- it's the only one that exists yet,
// but the check itself (src/http/csrf.ts) is global middleware applied
// before routing, so this proves the mechanism every future write endpoint
// inherits, not just this one route.

describe("CSRF / Origin validation on writes", () => {
  let harness: TestHarness | undefined;

  afterEach(() => {
    harness?.close();
  });

  const loginBody = { email: "dev@sentinel.demo", password: DEMO_PASSWORD };

  it("rejects a write with no Origin header", async () => {
    harness = createTestApp();
    const response = await request(harness.app)
      .post("/api/auth/login")
      .set("Sec-Fetch-Site", "same-origin")
      .send(loginBody);

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("CSRF_VALIDATION_FAILED");
  });

  it("rejects a write with a foreign Origin header", async () => {
    harness = createTestApp();
    const response = await request(harness.app)
      .post("/api/auth/login")
      .set("Origin", "https://evil.example")
      .set("Sec-Fetch-Site", "same-origin")
      .send(loginBody);

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("CSRF_VALIDATION_FAILED");
  });

  it("rejects a write with no Sec-Fetch-Site header", async () => {
    harness = createTestApp();
    const response = await request(harness.app).post("/api/auth/login").set("Origin", TRUSTED_ORIGIN).send(loginBody);

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("CSRF_VALIDATION_FAILED");
  });

  it("rejects a write with Sec-Fetch-Site: cross-site even when Origin matches", async () => {
    harness = createTestApp();
    const response = await request(harness.app)
      .post("/api/auth/login")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Sec-Fetch-Site", "cross-site")
      .send(loginBody);

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("CSRF_VALIDATION_FAILED");
  });

  it("accepts a write with a matching Origin and Sec-Fetch-Site: same-origin", async () => {
    harness = createTestApp();
    const response = await request(harness.app)
      .post("/api/auth/login")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Sec-Fetch-Site", "same-origin")
      .send(loginBody);

    expect(response.status).toBe(200);
  });

  it("does not enforce Origin/Sec-Fetch-Site on GET requests", async () => {
    harness = createTestApp();
    const response = await request(harness.app).get("/health");

    expect(response.status).toBe(200);
  });
});
