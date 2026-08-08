import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { DEFAULT_SECURITY_POLICY_CONFIG } from "sentinel-core";
import { createTestApp, TRUSTED_ORIGIN, type TestHarness } from "../helpers/harness.js";
import { approvalGrants, approvalRequests } from "../../src/db/schema.js";

function post(harness: TestHarness, path: string) {
  return (agent: Awaited<ReturnType<TestHarness["as"]>>) =>
    agent.post(path).set("Origin", TRUSTED_ORIGIN).set("Sec-Fetch-Site", "same-origin");
}

async function prepareStagingRetry(harness: TestHarness) {
  const agent = await harness.as("release-manager@sentinel.demo");
  const response = await post(harness, "/api/tools/deployment-retry/prepare")(agent).send({
    deploymentId: harness.seed.deployments.v120Staging,
  });
  return response.body.approvalRequestId as string;
}

async function prepareProductionRollback(harness: TestHarness) {
  const agent = await harness.as("approver@sentinel.demo");
  const response = await post(harness, "/api/tools/release-rollback/prepare")(agent).send({
    environment: "production",
    releaseId: harness.seed.releases.v100,
  });
  return response.body.approvalRequestId as string;
}

describe("GET /api/approval-requests/:id", () => {
  let harness: TestHarness | undefined;

  afterEach(() => {
    harness?.close();
  });

  it("returns the pending request for any authenticated user, not only one who could act on it", async () => {
    harness = createTestApp();
    const approvalRequestId = await prepareStagingRetry(harness);

    const devAgent = await harness.as("dev@sentinel.demo");
    const response = await devAgent.get(`/api/approval-requests/${approvalRequestId}`);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: approvalRequestId,
      action: "deployment_retry",
      status: "pending",
      riskCategory: "write_low",
      requiredScope: "deployment:retry",
    });
    expect(response.body.impactPreview).toBeDefined();
    // parameters ARE included -- the normal UI's execute step needs to
    // resubmit them, and they aren't secrets (revised from the original
    // Phase 6 decision; see the doc comment on ApprovalRequestViewSchema).
    expect(response.body.parameters).toEqual({ deploymentId: harness.seed.deployments.v120Staging });
    // parameterHash IS included, and must match what the request was actually
    // bound with -- the review screen shows the reviewer what their approval
    // commits to. Publishing it discloses nothing: every input to the digest
    // ({action, environment, targetId, parameters}) is already in this same
    // response, so any client could compute it. See ApprovalRequestViewSchema.
    const storedRow = harness.db.db.select().from(approvalRequests).where(eq(approvalRequests.id, approvalRequestId)).get();
    expect(response.body.parameterHash).toBe(storedRow?.parameterHash);
  });

  it("returns 404 for a nonexistent id", async () => {
    harness = createTestApp();
    const agent = await harness.as("dev@sentinel.demo");
    const response = await agent.get("/api/approval-requests/does-not-exist");
    expect(response.status).toBe(404);
  });

  it("lazily expires a stale pending request on read", async () => {
    harness = createTestApp();
    const approvalRequestId = await prepareStagingRetry(harness);

    harness.clock.advance(DEFAULT_SECURITY_POLICY_CONFIG.approvalRequestExpiryMs + 1);

    const agent = await harness.as("dev@sentinel.demo");
    const response = await agent.get(`/api/approval-requests/${approvalRequestId}`);

    expect(response.status).toBe(200);
    expect(response.body.status).toBe("expired");

    const row = harness.db.db.select().from(approvalRequests).where(eq(approvalRequests.id, approvalRequestId)).get();
    expect(row?.status).toBe("expired");
  });
});

describe("POST /api/approval-requests/:id/approve", () => {
  let harness: TestHarness | undefined;

  afterEach(() => {
    harness?.close();
  });

  it("issues a Grant for a write_low request with no reason required", async () => {
    harness = createTestApp();
    const approvalRequestId = await prepareStagingRetry(harness);
    const requestRow = harness.db.db.select().from(approvalRequests).where(eq(approvalRequests.id, approvalRequestId)).get();

    const agent = await harness.as("release-manager@sentinel.demo");
    const response = await post(harness, `/api/approval-requests/${approvalRequestId}/approve`)(agent).send({});

    expect(response.status).toBe(201);
    expect(response.body.status).toBe("approved");
    expect(response.body.correlationId).toBe(requestRow?.correlationId);

    const grant = harness.db.db.select().from(approvalGrants).where(eq(approvalGrants.id, response.body.approvalGrantId)).get();
    expect(grant).toMatchObject({
      approvalRequestId,
      approvedByUserId: harness.seed.users.releaseManager,
      parameterHash: requestRow?.parameterHash,
      riskCategory: "write_low",
      approvalReason: null,
      correlationId: requestRow?.correlationId,
      consumedAt: null,
    });
    expect(grant?.expiresAt).toBe(grant!.createdAt + DEFAULT_SECURITY_POLICY_CONFIG.approvalGrantExpiryMs);
  });

  it("issues a Grant for a write_high request when a reason is provided", async () => {
    harness = createTestApp();
    const approvalRequestId = await prepareProductionRollback(harness);

    const agent = await harness.as("approver@sentinel.demo");
    const response = await post(harness, `/api/approval-requests/${approvalRequestId}/approve`)(agent).send({
      reason: "Customer-impacting regression, rolling back per incident review.",
    });

    expect(response.status).toBe(201);
    const grant = harness.db.db.select().from(approvalGrants).where(eq(approvalGrants.id, response.body.approvalGrantId)).get();
    expect(grant?.approvalReason).toBe("Customer-impacting regression, rolling back per incident review.");
    expect(grant?.riskCategory).toBe("write_high");
  });

  it("rejects a write_high approval with no reason, and creates no Grant", async () => {
    harness = createTestApp();
    const approvalRequestId = await prepareProductionRollback(harness);

    const agent = await harness.as("approver@sentinel.demo");
    const response = await post(harness, `/api/approval-requests/${approvalRequestId}/approve`)(agent).send({});

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("APPROVAL_REASON_REQUIRED");

    expect(harness.db.db.select().from(approvalGrants).all()).toHaveLength(0);
    const row = harness.db.db.select().from(approvalRequests).where(eq(approvalRequests.id, approvalRequestId)).get();
    expect(row?.status).toBe("pending");
  });

  it("rejects an empty-string reason as equivalent to no reason", async () => {
    harness = createTestApp();
    const approvalRequestId = await prepareProductionRollback(harness);

    const agent = await harness.as("approver@sentinel.demo");
    const response = await post(harness, `/api/approval-requests/${approvalRequestId}/approve`)(agent).send({
      reason: "",
    });

    expect(response.status).toBe(400);
  });

  it("approving twice yields exactly one Grant -- the second attempt is rejected", async () => {
    harness = createTestApp();
    const approvalRequestId = await prepareStagingRetry(harness);
    const agent = await harness.as("release-manager@sentinel.demo");

    const first = await post(harness, `/api/approval-requests/${approvalRequestId}/approve`)(agent).send({});
    expect(first.status).toBe(201);

    const second = await post(harness, `/api/approval-requests/${approvalRequestId}/approve`)(agent).send({});
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("APPROVAL_REQUEST_NOT_PENDING");

    const grants = harness.db.db.select().from(approvalGrants).where(eq(approvalGrants.approvalRequestId, approvalRequestId)).all();
    expect(grants).toHaveLength(1);
  });

  it("rejects approving an expired request, and creates no Grant", async () => {
    harness = createTestApp();
    const approvalRequestId = await prepareStagingRetry(harness);

    harness.clock.advance(DEFAULT_SECURITY_POLICY_CONFIG.approvalRequestExpiryMs + 1);

    const agent = await harness.as("release-manager@sentinel.demo");
    const response = await post(harness, `/api/approval-requests/${approvalRequestId}/approve`)(agent).send({});

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("APPROVAL_REQUEST_EXPIRED");
    expect(harness.db.db.select().from(approvalGrants).all()).toHaveLength(0);

    const row = harness.db.db.select().from(approvalRequests).where(eq(approvalRequests.id, approvalRequestId)).get();
    expect(row?.status).toBe("expired");

    const trace = harness.auditTrace(response.body.correlationId);
    expect(trace.at(-1)).toMatchObject({ eventType: "approval_expired", safeErrorCode: "APPROVAL_REQUEST_EXPIRED" });
  });

  it("re-validates the approver's scope: a user without the required scope is denied even for an otherwise-valid pending request", async () => {
    harness = createTestApp();
    const approvalRequestId = await prepareProductionRollback(harness);

    const unauthorizedAgent = await harness.as("release-manager@sentinel.demo");
    const denied = await post(harness, `/api/approval-requests/${approvalRequestId}/approve`)(unauthorizedAgent).send({
      reason: "trying anyway",
    });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("INSUFFICIENT_SCOPE");

    // The request is untouched and can still be approved by someone who does hold the scope.
    const row = harness.db.db.select().from(approvalRequests).where(eq(approvalRequests.id, approvalRequestId)).get();
    expect(row?.status).toBe("pending");

    const authorizedAgent = await harness.as("approver@sentinel.demo");
    const approved = await post(harness, `/api/approval-requests/${approvalRequestId}/approve`)(authorizedAgent).send({
      reason: "actually authorized",
    });
    expect(approved.status).toBe(201);
  });

  it("rejects approving a request that was already denied", async () => {
    harness = createTestApp();
    const approvalRequestId = await prepareStagingRetry(harness);
    const agent = await harness.as("release-manager@sentinel.demo");

    await post(harness, `/api/approval-requests/${approvalRequestId}/deny`)(agent).send({});
    const response = await post(harness, `/api/approval-requests/${approvalRequestId}/approve`)(agent).send({});

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("APPROVAL_REQUEST_NOT_PENDING");
  });

  it("returns 404 for a nonexistent approval request", async () => {
    harness = createTestApp();
    const agent = await harness.as("release-manager@sentinel.demo");
    const response = await post(harness, "/api/approval-requests/does-not-exist/approve")(agent).send({});
    expect(response.status).toBe(404);
  });

  it("rejects an unknown extra field in the body (strict schema)", async () => {
    harness = createTestApp();
    const approvalRequestId = await prepareStagingRetry(harness);
    const agent = await harness.as("release-manager@sentinel.demo");

    const response = await post(harness, `/api/approval-requests/${approvalRequestId}/approve`)(agent).send({
      reason: "fine",
      grantId: "attacker-supplied-id",
    });

    expect(response.status).toBe(400);
  });

  it("writes the full audit sequence for a successful write_low approval", async () => {
    harness = createTestApp();
    const approvalRequestId = await prepareStagingRetry(harness);
    const agent = await harness.as("release-manager@sentinel.demo");

    const response = await post(harness, `/api/approval-requests/${approvalRequestId}/approve`)(agent).send({});
    const trace = harness.auditTrace(response.body.correlationId);

    // action_requested/validation_result/authorization_decision/policy_decision/
    // approval_request_created came from the prepare call earlier in this
    // same correlationId's lifecycle; these are the two new events approval adds.
    const approvalSteps = trace.slice(-2);
    expect(approvalSteps.map((e) => e.eventType)).toEqual(["authorization_decision", "approval_granted"]);
    expect(approvalSteps.at(-1)?.approvalGrantId).toBe(response.body.approvalGrantId);
  });

  it("writes an authorization_decision then a validation_result for a write_high denial missing its reason", async () => {
    harness = createTestApp();
    const approvalRequestId = await prepareProductionRollback(harness);
    const agent = await harness.as("approver@sentinel.demo");

    const response = await post(harness, `/api/approval-requests/${approvalRequestId}/approve`)(agent).send({});
    const trace = harness.auditTrace(response.body.correlationId);
    const approvalSteps = trace.slice(-2);

    expect(approvalSteps.map((e) => e.eventType)).toEqual(["authorization_decision", "validation_result"]);
    expect(approvalSteps.at(-1)?.safeErrorCode).toBe("APPROVAL_REASON_REQUIRED");
  });
});

describe("POST /api/approval-requests/:id/deny", () => {
  let harness: TestHarness | undefined;

  afterEach(() => {
    harness?.close();
  });

  it("denies a pending request, creating no Grant", async () => {
    harness = createTestApp();
    const approvalRequestId = await prepareStagingRetry(harness);
    const agent = await harness.as("release-manager@sentinel.demo");

    const response = await post(harness, `/api/approval-requests/${approvalRequestId}/deny`)(agent).send({});

    expect(response.status).toBe(200);
    expect(response.body.status).toBe("denied");
    expect(harness.db.db.select().from(approvalGrants).all()).toHaveLength(0);

    const row = harness.db.db.select().from(approvalRequests).where(eq(approvalRequests.id, approvalRequestId)).get();
    expect(row?.status).toBe("denied");
  });

  it("does not require a reason even for write_high", async () => {
    harness = createTestApp();
    const approvalRequestId = await prepareProductionRollback(harness);
    const agent = await harness.as("approver@sentinel.demo");

    const response = await post(harness, `/api/approval-requests/${approvalRequestId}/deny`)(agent).send({});
    expect(response.status).toBe(200);
  });

  it("rejects denial by a user lacking the required scope", async () => {
    harness = createTestApp();
    const approvalRequestId = await prepareProductionRollback(harness);
    const agent = await harness.as("release-manager@sentinel.demo");

    const response = await post(harness, `/api/approval-requests/${approvalRequestId}/deny`)(agent).send({});
    expect(response.status).toBe(403);

    const row = harness.db.db.select().from(approvalRequests).where(eq(approvalRequests.id, approvalRequestId)).get();
    expect(row?.status).toBe("pending");
  });

  it("rejects denying an already-approved request", async () => {
    harness = createTestApp();
    const approvalRequestId = await prepareStagingRetry(harness);
    const agent = await harness.as("release-manager@sentinel.demo");

    await post(harness, `/api/approval-requests/${approvalRequestId}/approve`)(agent).send({});
    const response = await post(harness, `/api/approval-requests/${approvalRequestId}/deny`)(agent).send({});

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("APPROVAL_REQUEST_NOT_PENDING");
  });

  it("rejects denying an expired request", async () => {
    harness = createTestApp();
    const approvalRequestId = await prepareStagingRetry(harness);
    harness.clock.advance(DEFAULT_SECURITY_POLICY_CONFIG.approvalRequestExpiryMs + 1);

    const agent = await harness.as("release-manager@sentinel.demo");
    const response = await post(harness, `/api/approval-requests/${approvalRequestId}/deny`)(agent).send({});

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("APPROVAL_REQUEST_EXPIRED");

    // deny's load-failure path previously didn't audit at all -- this
    // confirms the gap found and fixed in Phase 8 stays fixed.
    const trace = harness.auditTrace(response.body.correlationId);
    expect(trace.at(-1)).toMatchObject({ eventType: "approval_expired", safeErrorCode: "APPROVAL_REQUEST_EXPIRED" });
  });
});
