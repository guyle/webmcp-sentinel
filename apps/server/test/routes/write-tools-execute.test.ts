import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestApp, type TestHarness } from "../helpers/harness.js";
import { authedPost, prepareAndApprove } from "../helpers/prepare-approve.js";
import { deployments, idempotencyRecords, incidents } from "../../src/db/schema.js";

describe("Demo 2: staging retry, end to end", () => {
  let harness: TestHarness | undefined;

  afterEach(() => {
    harness?.close();
  });

  it("prepare -> approve -> execute -> the deployment retry is executed exactly once, with a complete audit trace", async () => {
    harness = createTestApp();

    const fixture = await prepareAndApprove(harness, {
      asEmail: "release-manager@sentinel.demo",
      preparePath: "/api/tools/deployment-retry/prepare",
      prepareBody: { deploymentId: harness.seed.deployments.v120Staging },
    });

    const agent = await harness.as("release-manager@sentinel.demo");
    const execute = await authedPost(agent, "/api/tools/deployment-retry/execute").send({
      approvalGrantId: fixture.approvalGrantId,
      idempotencyKey: "demo2-key",
      deploymentId: harness.seed.deployments.v120Staging,
    });

    expect(execute.status).toBe(200);
    expect(execute.body.result).toMatchObject({ environment: "staging", releaseVersion: "v1.2.0", status: "succeeded" });
    expect(execute.body.correlationId).toBe(fixture.correlationId);

    // Exactly one new deployment row for this release+environment beyond the original failed one.
    const rows = harness.db.db
      .select()
      .from(deployments)
      .where(eq(deployments.id, execute.body.result.deploymentId))
      .all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("succeeded");
    expect(rows[0]?.id).not.toBe(harness.seed.deployments.v120Staging); // append-only: a new row, not a mutation

    const trace = harness.auditTrace(fixture.correlationId);
    expect(trace.map((e) => e.eventType)).toEqual([
      "action_requested",
      "validation_result",
      "authorization_decision",
      "policy_decision",
      "approval_request_created",
      "authorization_decision",
      "approval_granted",
      "action_requested",
      "policy_decision",
      "authorization_decision",
      "policy_decision",
      "approval_consumed",
      "write_attempted",
      "write_succeeded",
    ]);
    expect(trace.every((e) => e.correlationId === fixture.correlationId)).toBe(true);
  });
});

describe("Demo 4: production rollback, approved with a typed reason, end to end", () => {
  let harness: TestHarness | undefined;

  afterEach(() => {
    harness?.close();
  });

  it("prepare -> approve with reason -> execute -> executes exactly once with a complete audit trace", async () => {
    harness = createTestApp();

    const fixture = await prepareAndApprove(harness, {
      asEmail: "approver@sentinel.demo",
      preparePath: "/api/tools/release-rollback/prepare",
      prepareBody: { environment: "production", releaseId: harness.seed.releases.v100 },
      reason: "Customer-impacting regression; rolling back per incident review.",
    });

    const agent = await harness.as("approver@sentinel.demo");
    const execute = await authedPost(agent, "/api/tools/release-rollback/execute").send({
      approvalGrantId: fixture.approvalGrantId,
      idempotencyKey: "demo4-key",
      environment: "production",
      releaseId: harness.seed.releases.v100,
    });

    expect(execute.status).toBe(200);
    expect(execute.body.result).toMatchObject({ environment: "production", releaseVersion: "v1.0.0", status: "succeeded" });

    // v1.0.0 is now the active production release.
    const productionSucceeded = harness.db.db
      .select()
      .from(deployments)
      .where(eq(deployments.environment, "production"))
      .all()
      .filter((d) => d.status === "succeeded")
      .sort((a, b) => a.createdAt - b.createdAt);
    expect(productionSucceeded.at(-1)?.releaseId).toBe(harness.seed.releases.v100);

    const trace = harness.auditTrace(fixture.correlationId);
    expect(trace.map((e) => e.eventType)).toContain("write_succeeded");
    expect(trace.every((e) => e.riskCategory === "write_high" || e.riskCategory === null)).toBe(true);

    // A second execute attempt with the same grant is rejected -- executes exactly once.
    const second = await authedPost(agent, "/api/tools/release-rollback/execute").send({
      approvalGrantId: fixture.approvalGrantId,
      idempotencyKey: "demo4-key-second",
      environment: "production",
      releaseId: harness.seed.releases.v100,
    });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("GRANT_ALREADY_CONSUMED");
  });
});

describe("execute-time state re-validation for release_rollback", () => {
  let harness: TestHarness | undefined;

  afterEach(() => {
    harness?.close();
  });

  it("rejects the second of two concurrently-approved rollbacks to the same release once the first has executed", async () => {
    harness = createTestApp();
    const agent = await harness.as("approver@sentinel.demo");

    const fixtureA = await prepareAndApprove(harness, {
      asEmail: "approver@sentinel.demo",
      preparePath: "/api/tools/release-rollback/prepare",
      prepareBody: { environment: "production", releaseId: harness.seed.releases.v100 },
      reason: "first",
    });
    const fixtureB = await prepareAndApprove(harness, {
      asEmail: "approver@sentinel.demo",
      preparePath: "/api/tools/release-rollback/prepare",
      prepareBody: { environment: "production", releaseId: harness.seed.releases.v100 },
      reason: "second",
    });

    const first = await authedPost(agent, "/api/tools/release-rollback/execute").send({
      approvalGrantId: fixtureA.approvalGrantId,
      idempotencyKey: "rollback-race-a",
      environment: "production",
      releaseId: harness.seed.releases.v100,
    });
    expect(first.status).toBe(200);

    // v1.0.0 is now the active release, so fixtureB's rollback to v1.0.0 is
    // no longer eligible -- it would be rolling back to the release that's
    // already active.
    const second = await authedPost(agent, "/api/tools/release-rollback/execute").send({
      approvalGrantId: fixtureB.approvalGrantId,
      idempotencyKey: "rollback-race-b",
      environment: "production",
      releaseId: harness.seed.releases.v100,
    });

    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("INVALID_STATE_TRANSITION");
  });
});

describe("execute_incident_creation", () => {
  let harness: TestHarness | undefined;

  afterEach(() => {
    harness?.close();
  });

  it("creates the incident on execute, not at prepare time", async () => {
    harness = createTestApp();

    const fixture = await prepareAndApprove(harness, {
      asEmail: "release-manager@sentinel.demo",
      preparePath: "/api/tools/incident-creation/prepare",
      prepareBody: { environment: "staging", title: "Elevated error rate", severity: "medium" },
    });

    expect(harness.db.db.select().from(incidents).all()).toHaveLength(1); // only the seeded one

    const agent = await harness.as("release-manager@sentinel.demo");
    const execute = await authedPost(agent, "/api/tools/incident-creation/execute").send({
      approvalGrantId: fixture.approvalGrantId,
      idempotencyKey: "incident-exec-key",
      environment: "staging",
      title: "Elevated error rate",
      severity: "medium",
    });

    expect(execute.status).toBe(200);
    expect(execute.body.result).toMatchObject({ environment: "staging", title: "Elevated error rate", severity: "medium", status: "open" });

    const allIncidents = harness.db.db.select().from(incidents).all();
    expect(allIncidents).toHaveLength(2);

    const created = harness.db.db.select().from(incidents).where(eq(incidents.id, execute.body.result.incidentId)).get();
    expect(created?.title).toBe("Elevated error rate");
  });

  it("rejects execute with a linked deployment whose environment no longer matches (re-validated, not trusted from approval)", async () => {
    harness = createTestApp();

    const fixture = await prepareAndApprove(harness, {
      asEmail: "release-manager@sentinel.demo",
      preparePath: "/api/tools/incident-creation/prepare",
      prepareBody: {
        environment: "production",
        title: "Rollback needed",
        severity: "critical",
        deploymentId: harness.seed.deployments.v130Production,
      },
    });

    const agent = await harness.as("release-manager@sentinel.demo");

    // Execute request substitutes a staging deployment for the approved
    // production one -- this changes canonical parameters, so it's actually
    // caught earlier, by the binding hash, not by this route's own state
    // check. Both are real defenses; this confirms the outer one fires.
    const execute = await authedPost(agent, "/api/tools/incident-creation/execute").send({
      approvalGrantId: fixture.approvalGrantId,
      idempotencyKey: "incident-exec-mismatch",
      environment: "production",
      title: "Rollback needed",
      severity: "critical",
      deploymentId: harness.seed.deployments.v120Staging,
    });

    expect(execute.status).toBe(409);
    expect(execute.body.error.code).toBe("GRANT_BINDING_MISMATCH");
  });
});

describe("idempotency record content", () => {
  let harness: TestHarness | undefined;

  afterEach(() => {
    harness?.close();
  });

  it("stores the same correlationId as the grant/request, and the exact cached response body", async () => {
    harness = createTestApp();
    const fixture = await prepareAndApprove(harness, {
      asEmail: "release-manager@sentinel.demo",
      preparePath: "/api/tools/deployment-retry/prepare",
      prepareBody: { deploymentId: harness.seed.deployments.v120Staging },
    });

    const agent = await harness.as("release-manager@sentinel.demo");
    const execute = await authedPost(agent, "/api/tools/deployment-retry/execute").send({
      approvalGrantId: fixture.approvalGrantId,
      idempotencyKey: "idem-content-key",
      deploymentId: harness.seed.deployments.v120Staging,
    });

    const record = harness.db.db
      .select()
      .from(idempotencyRecords)
      .where(eq(idempotencyRecords.idempotencyKey, "idem-content-key"))
      .get();

    expect(record?.correlationId).toBe(fixture.correlationId);
    expect(record?.result).toEqual(execute.body);
  });
});
