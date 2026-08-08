import { afterEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, TRUSTED_ORIGIN, type TestHarness } from "../helpers/harness.js";
import { prepareAndApprove } from "../helpers/prepare-approve.js";

describe("GET /api/releases", () => {
  let harness: TestHarness | undefined;

  afterEach(() => {
    harness?.close();
  });

  it("lists all seeded releases", async () => {
    harness = createTestApp();
    const agent = await harness.as("dev@sentinel.demo");
    const response = await agent.get("/api/releases");

    expect(response.status).toBe(200);
    expect(response.body.releases.map((r: { version: string }) => r.version).sort()).toEqual([
      "v1.0.0",
      "v1.1.0",
      "v1.2.0",
      "v1.3.0",
    ]);
  });

  it("requires a session", async () => {
    harness = createTestApp();
    const response = await request(harness.app).get("/api/releases");
    expect(response.status).toBe(401);
  });
});

describe("GET /api/audit", () => {
  let harness: TestHarness | undefined;

  afterEach(() => {
    harness?.close();
  });

  it("returns the ordered trace for a correlation ID, viewable by any authenticated user", async () => {
    harness = createTestApp();
    const fixture = await prepareAndApprove(harness, {
      asEmail: "release-manager@sentinel.demo",
      preparePath: "/api/tools/deployment-retry/prepare",
      prepareBody: { deploymentId: harness.seed.deployments.v120Staging },
    });

    const devAgent = await harness.as("dev@sentinel.demo");
    const response = await devAgent.get("/api/audit").query({ correlationId: fixture.correlationId });

    expect(response.status).toBe(200);
    expect(response.body.correlationId).toBe(fixture.correlationId);
    expect(response.body.events.map((e: { eventType: string }) => e.eventType)).toEqual([
      "action_requested",
      "validation_result",
      "authorization_decision",
      "policy_decision",
      "approval_request_created",
      "authorization_decision",
      "approval_granted",
    ]);
  });

  it("returns an empty list for an unknown correlation ID rather than an error", async () => {
    harness = createTestApp();
    const agent = await harness.as("dev@sentinel.demo");
    const response = await agent.get("/api/audit").query({ correlationId: "no-such-correlation-id" });

    expect(response.status).toBe(200);
    expect(response.body.events).toEqual([]);
  });

  it("rejects a missing correlationId query parameter", async () => {
    harness = createTestApp();
    const agent = await harness.as("dev@sentinel.demo");
    const response = await agent.get("/api/audit");
    expect(response.status).toBe(400);
  });
});

describe("GET /api/audit/recent", () => {
  let harness: TestHarness | undefined;

  afterEach(() => {
    harness?.close();
  });

  it("summarizes each correlation as one row so the audit view is reachable without an ID in hand", async () => {
    harness = createTestApp();
    const fixture = await prepareAndApprove(harness, {
      asEmail: "release-manager@sentinel.demo",
      preparePath: "/api/tools/deployment-retry/prepare",
      prepareBody: { deploymentId: harness.seed.deployments.v120Staging },
    });

    const agent = await harness.as("dev@sentinel.demo");
    const response = await agent.get("/api/audit/recent");

    expect(response.status).toBe(200);
    const trace = response.body.traces.find(
      (t: { correlationId: string }) => t.correlationId === fixture.correlationId,
    );
    // One row per correlation, not one per event -- the whole point of the index.
    expect(trace).toMatchObject({ action: "deployment_retry", outcome: "success" });
    expect(trace.eventCount).toBeGreaterThan(1);
  });

  it("reports a denied action as a failure outcome", async () => {
    harness = createTestApp();
    const agent = await harness.as("release-manager@sentinel.demo");
    // release-manager lacks production:rollback.
    await agent
      .post("/api/tools/release-rollback/prepare")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Sec-Fetch-Site", "same-origin")
      .send({ environment: "production", releaseId: harness.seed.releases.v100 });

    const response = await agent.get("/api/audit/recent");
    expect(response.status).toBe(200);
    expect(response.body.traces.some((t: { outcome: string }) => t.outcome === "failure")).toBe(true);
  });

  it("requires a session", async () => {
    harness = createTestApp();
    const response = await request(harness.app).get("/api/audit/recent");
    expect(response.status).toBe(401);
  });
});
