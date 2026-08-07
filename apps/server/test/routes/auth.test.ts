import { afterEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, TRUSTED_ORIGIN, type TestHarness } from "../helpers/harness.js";
import { DEMO_PASSWORD } from "../../src/seed/seed-data.js";
import { SESSION_DURATION_MS } from "../../src/http/session.js";

function post(harness: TestHarness, path: string) {
  return request(harness.app).post(path).set("Origin", TRUSTED_ORIGIN).set("Sec-Fetch-Site", "same-origin");
}

describe("POST /api/auth/login", () => {
  let harness: TestHarness | undefined;

  afterEach(() => {
    harness?.close();
  });

  it("succeeds with correct credentials and sets an HttpOnly, SameSite=Strict session cookie", async () => {
    harness = createTestApp();
    const response = await post(harness, "/api/auth/login").send({
      email: "dev@sentinel.demo",
      password: DEMO_PASSWORD,
    });

    expect(response.status).toBe(200);
    expect(response.body.user).toMatchObject({ email: "dev@sentinel.demo", scopes: ["release:read"] });
    expect(response.body.user.passwordHash).toBeUndefined();

    const cookie = response.headers["set-cookie"]?.[0] ?? "";
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
  });

  it("rejects an unknown email with the same response as a wrong password", async () => {
    harness = createTestApp();

    const unknownEmail = await post(harness, "/api/auth/login").send({
      email: "nobody@sentinel.demo",
      password: DEMO_PASSWORD,
    });
    const wrongPassword = await post(harness, "/api/auth/login").send({
      email: "dev@sentinel.demo",
      password: "not the right password",
    });

    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.body).toEqual(wrongPassword.body);
    expect(unknownEmail.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("rejects a malformed body (missing password)", async () => {
    harness = createTestApp();
    const response = await post(harness, "/api/auth/login").send({ email: "dev@sentinel.demo" });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects an unknown extra field (strict schema)", async () => {
    harness = createTestApp();
    const response = await post(harness, "/api/auth/login").send({
      email: "dev@sentinel.demo",
      password: DEMO_PASSWORD,
      scopes: ["production:rollback"],
    });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });
});

describe("GET /api/auth/me", () => {
  let harness: TestHarness | undefined;

  afterEach(() => {
    harness?.close();
  });

  it("rejects a request with no session", async () => {
    harness = createTestApp();
    const response = await request(harness.app).get("/api/auth/me");

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("rejects a request with a garbage session cookie", async () => {
    harness = createTestApp();
    const response = await request(harness.app).get("/api/auth/me").set("Cookie", "sentinel_session=not-a-real-session");

    expect(response.status).toBe(401);
  });

  it("returns the current user's identity and scopes, freshly looked up, for a valid session", async () => {
    harness = createTestApp();
    const agent = await harness.as("approver@sentinel.demo");
    const response = await agent.get("/api/auth/me");

    expect(response.status).toBe(200);
    expect(response.body.user).toMatchObject({
      email: "approver@sentinel.demo",
      scopes: ["release:read", "production:rollback"],
    });
  });

  it("rejects a session past its expiry", async () => {
    harness = createTestApp();
    const agent = await harness.as("dev@sentinel.demo");

    harness.clock.advance(SESSION_DURATION_MS + 1);

    const response = await agent.get("/api/auth/me");
    expect(response.status).toBe(401);
  });
});

describe("POST /api/auth/logout", () => {
  let harness: TestHarness | undefined;

  afterEach(() => {
    harness?.close();
  });

  it("requires a session", async () => {
    harness = createTestApp();
    const response = await post(harness, "/api/auth/logout");

    expect(response.status).toBe(401);
  });

  it("invalidates the session so it can no longer be used", async () => {
    harness = createTestApp();
    const agent = await harness.as("dev@sentinel.demo");

    const logoutResponse = await agent.post("/api/auth/logout").set("Origin", TRUSTED_ORIGIN).set("Sec-Fetch-Site", "same-origin");
    expect(logoutResponse.status).toBe(204);

    const meResponse = await agent.get("/api/auth/me");
    expect(meResponse.status).toBe(401);
  });
});
