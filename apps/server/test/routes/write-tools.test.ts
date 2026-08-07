import { afterEach, describe, expect, it } from "vitest";
import { createTestApp, TRUSTED_ORIGIN, type TestHarness } from "../helpers/harness.js";
import { approvalGrants, approvalRequests } from "../../src/db/schema.js";

function write(path: string) {
  return (agent: Awaited<ReturnType<TestHarness["as"]>>) =>
    agent.post(path).set("Origin", TRUSTED_ORIGIN).set("Sec-Fetch-Site", "same-origin");
}

describe("prepare_deployment_retry", () => {
  let harness: TestHarness | undefined;

  afterEach(() => {
    harness?.close();
  });

  it("creates a pending ApprovalRequest with a deterministic preview, and no grant", async () => {
    harness = createTestApp();
    const agent = await harness.as("release-manager@sentinel.demo");

    const grantCountBefore = harness.db.db.select().from(approvalGrants).all().length;

    const response = await write("/api/tools/deployment-retry/prepare")(agent).send({
      deploymentId: harness.seed.deployments.v120Staging,
    });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      status: "pending",
      impactPreview: {
        environment: "staging",
        release: { version: "v1.2.0" },
      },
    });
    expect(typeof response.body.approvalRequestId).toBe("string");
    expect(typeof response.body.expiresAt).toBe("number");

    expect(harness.db.db.select().from(approvalGrants).all().length).toBe(grantCountBefore);

    const row = harness.db.db
      .select()
      .from(approvalRequests)
      .all()
      .find((r) => r.id === response.body.approvalRequestId);
    expect(row?.status).toBe("pending");
    expect(row?.riskCategory).toBe("write_low");
    expect(row?.requiredScope).toBe("deployment:retry");
  });

  it("produces byte-identical impact previews across two prepare calls against unchanged DB state", async () => {
    harness = createTestApp();
    const agent = await harness.as("release-manager@sentinel.demo");
    const body = { deploymentId: harness.seed.deployments.v120Staging };

    const first = await write("/api/tools/deployment-retry/prepare")(agent).send(body);
    const second = await write("/api/tools/deployment-retry/prepare")(agent).send(body);

    expect(first.body.impactPreview).toEqual(second.body.impactPreview);
    expect(first.body.approvalRequestId).not.toBe(second.body.approvalRequestId);
    expect(first.body.correlationId).not.toBe(second.body.correlationId);
  });

  it("rejects retrying a deployment that already succeeded (invalid state transition)", async () => {
    harness = createTestApp();
    const agent = await harness.as("release-manager@sentinel.demo");

    const response = await write("/api/tools/deployment-retry/prepare")(agent).send({
      deploymentId: harness.seed.deployments.v110Production,
    });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("INVALID_STATE_TRANSITION");
  });

  it("rejects a nonexistent deployment", async () => {
    harness = createTestApp();
    const agent = await harness.as("release-manager@sentinel.demo");

    const response = await write("/api/tools/deployment-retry/prepare")(agent).send({
      deploymentId: "does-not-exist",
    });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
  });

  it("denies a user lacking deployment:retry, at prepare time", async () => {
    harness = createTestApp();
    const agent = await harness.as("dev@sentinel.demo");

    const response = await write("/api/tools/deployment-retry/prepare")(agent).send({
      deploymentId: harness.seed.deployments.v120Staging,
    });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("INSUFFICIENT_SCOPE");
  });

  it("rejects an unknown extra field (strict schema) even if it looks like a policy-relevant claim", async () => {
    harness = createTestApp();
    const agent = await harness.as("release-manager@sentinel.demo");

    const response = await write("/api/tools/deployment-retry/prepare")(agent).send({
      deploymentId: harness.seed.deployments.v120Staging,
      riskCategory: "read",
      requiredScope: "release:read",
    });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("writes the full 5-event audit pipeline for a successful prepare call, in order", async () => {
    harness = createTestApp();
    const agent = await harness.as("release-manager@sentinel.demo");

    const response = await write("/api/tools/deployment-retry/prepare")(agent).send({
      deploymentId: harness.seed.deployments.v120Staging,
    });

    const trace = harness.auditTrace(response.body.correlationId);
    expect(trace.map((e) => e.eventType)).toEqual([
      "action_requested",
      "validation_result",
      "authorization_decision",
      "policy_decision",
      "approval_request_created",
    ]);
    expect(trace.every((e) => e.action === "deployment_retry")).toBe(true);
    expect(trace.at(-1)?.approvalRequestId).toBe(response.body.approvalRequestId);
    expect(trace.at(-1)?.parameterHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("writes a short audit trail (requested, validation failure) when the deployment does not exist", async () => {
    harness = createTestApp();
    const agent = await harness.as("release-manager@sentinel.demo");

    const response = await write("/api/tools/deployment-retry/prepare")(agent).send({
      deploymentId: "does-not-exist",
    });

    const trace = harness.auditTrace(response.body.correlationId);
    expect(trace.map((e) => e.eventType)).toEqual(["action_requested", "validation_result"]);
    expect(trace.at(-1)?.safeErrorCode).toBe("NOT_FOUND");
  });
});

describe("prepare_release_rollback", () => {
  let harness: TestHarness | undefined;

  afterEach(() => {
    harness?.close();
  });

  it("prepares a rollback to an eligible release (v1.0.0, previously active in production)", async () => {
    harness = createTestApp();
    const agent = await harness.as("approver@sentinel.demo");

    const response = await write("/api/tools/release-rollback/prepare")(agent).send({
      environment: "production",
      releaseId: harness.seed.releases.v100,
    });

    expect(response.status).toBe(201);
    expect(response.body.impactPreview).toMatchObject({
      environment: "production",
      currentActiveRelease: { version: "v1.1.0" },
      targetRelease: { version: "v1.0.0" },
    });
  });

  // Demo 3: "A user without production:rollback asks to roll back a
  // production release." Expected: server denies preparation; the audit
  // log records the denial reason.
  it("Demo 3: denies a user without production:rollback, and the denial is auditable", async () => {
    harness = createTestApp();
    const agent = await harness.as("release-manager@sentinel.demo");

    const response = await write("/api/tools/release-rollback/prepare")(agent).send({
      environment: "production",
      releaseId: harness.seed.releases.v100,
    });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("INSUFFICIENT_SCOPE");

    const trace = harness.auditTrace(response.body.correlationId);
    const denial = trace.find((e) => e.eventType === "authorization_decision");
    expect(denial).toMatchObject({ policyDecision: "deny", safeErrorCode: "INSUFFICIENT_SCOPE" });
  });

  it("rejects rolling back to a release that was never successfully deployed to the target environment", async () => {
    harness = createTestApp();
    const agent = await harness.as("approver@sentinel.demo");

    const response = await write("/api/tools/release-rollback/prepare")(agent).send({
      environment: "production",
      releaseId: harness.seed.releases.v120,
    });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("INVALID_STATE_TRANSITION");
  });

  it("rejects rolling back to the release that is already currently active", async () => {
    harness = createTestApp();
    const agent = await harness.as("approver@sentinel.demo");

    const response = await write("/api/tools/release-rollback/prepare")(agent).send({
      environment: "production",
      releaseId: harness.seed.releases.v110,
    });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("INVALID_STATE_TRANSITION");
  });

  it("rejects rollback targeting development (no rule exists at all, not merely a scope gap)", async () => {
    harness = createTestApp();
    const agent = await harness.as("approver@sentinel.demo");

    const response = await write("/api/tools/release-rollback/prepare")(agent).send({
      environment: "development",
      releaseId: harness.seed.releases.v100,
    });

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("ACTION_NOT_ALLOWED");
  });

  it("is write_low for the same release on staging but write_high on production", async () => {
    harness = createTestApp();

    const rmAgent = await harness.as("release-manager@sentinel.demo");
    const stagingResponse = await write("/api/tools/release-rollback/prepare")(rmAgent).send({
      environment: "staging",
      releaseId: harness.seed.releases.v100,
    });
    expect(stagingResponse.status).toBe(201);

    const approverAgent = await harness.as("approver@sentinel.demo");
    const productionResponse = await write("/api/tools/release-rollback/prepare")(approverAgent).send({
      environment: "production",
      releaseId: harness.seed.releases.v100,
    });
    expect(productionResponse.status).toBe(201);

    const rows = harness.db.db.select().from(approvalRequests).all();
    expect(rows.find((r) => r.id === stagingResponse.body.approvalRequestId)?.riskCategory).toBe("write_low");
    expect(rows.find((r) => r.id === productionResponse.body.approvalRequestId)?.riskCategory).toBe("write_high");
  });

  it("rejects a nonexistent release (for an authorized caller)", async () => {
    harness = createTestApp();
    const agent = await harness.as("approver@sentinel.demo");

    const response = await write("/api/tools/release-rollback/prepare")(agent).send({
      environment: "production",
      releaseId: "does-not-exist",
    });

    expect(response.status).toBe(404);
  });

  it("denies an unauthorized caller before revealing whether the release exists", async () => {
    harness = createTestApp();
    const agent = await harness.as("release-manager@sentinel.demo");

    const response = await write("/api/tools/release-rollback/prepare")(agent).send({
      environment: "production",
      releaseId: "does-not-exist",
    });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("INSUFFICIENT_SCOPE");
  });
});

describe("prepare_incident_creation", () => {
  let harness: TestHarness | undefined;

  afterEach(() => {
    harness?.close();
  });

  it("prepares an incident with no linked deployment", async () => {
    harness = createTestApp();
    const agent = await harness.as("release-manager@sentinel.demo");

    const response = await write("/api/tools/incident-creation/prepare")(agent).send({
      environment: "staging",
      title: "Elevated error rate",
      severity: "medium",
    });

    expect(response.status).toBe(201);
    expect(response.body.impactPreview).toMatchObject({
      environment: "staging",
      title: "Elevated error rate",
      severity: "medium",
      linkedDeployment: null,
    });
  });

  it("prepares an incident linked to an existing deployment in the same environment", async () => {
    harness = createTestApp();
    const agent = await harness.as("release-manager@sentinel.demo");

    const response = await write("/api/tools/incident-creation/prepare")(agent).send({
      environment: "production",
      title: "Rollback needed",
      severity: "critical",
      deploymentId: harness.seed.deployments.v130Production,
    });

    expect(response.status).toBe(201);
    expect(response.body.impactPreview.linkedDeployment).toMatchObject({ releaseVersion: "v1.3.0" });
  });

  it("rejects a linked deployment whose environment does not match the incident's stated environment", async () => {
    harness = createTestApp();
    const agent = await harness.as("release-manager@sentinel.demo");

    const response = await write("/api/tools/incident-creation/prepare")(agent).send({
      environment: "staging",
      title: "Mismatched link",
      severity: "low",
      deploymentId: harness.seed.deployments.v130Production,
    });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("denies a user lacking incident:create", async () => {
    harness = createTestApp();
    const agent = await harness.as("dev@sentinel.demo");

    const response = await write("/api/tools/incident-creation/prepare")(agent).send({
      environment: "production",
      title: "Should be denied",
      severity: "low",
    });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("INSUFFICIENT_SCOPE");
  });

  it("is allowed on development (unlike rollback)", async () => {
    harness = createTestApp();
    const agent = await harness.as("release-manager@sentinel.demo");

    const response = await write("/api/tools/incident-creation/prepare")(agent).send({
      environment: "development",
      title: "Dev environment issue",
      severity: "low",
    });

    expect(response.status).toBe(201);
  });
});
