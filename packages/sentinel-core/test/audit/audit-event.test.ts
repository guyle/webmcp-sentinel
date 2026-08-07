import { describe, expect, it } from "vitest";
import { AuditEventSchema } from "../../src/audit/audit-event.js";

const validEvent = {
  id: "audit-1",
  correlationId: "corr-1",
  eventType: "action_requested",
  occurredAt: 1_700_000_000_000,
  actorId: "user-1",
  requestSource: "ui",
  action: "deployment_retry",
  riskCategory: "write_low",
  targetResourceIds: ["deployment-1"],
  parameterHash: null,
  policyDecision: null,
  approvalRequestId: null,
  approvalGrantId: null,
  outcome: null,
  safeErrorCode: null,
};

describe("AuditEventSchema", () => {
  it("accepts a fully-populated valid event", () => {
    expect(AuditEventSchema.safeParse(validEvent).success).toBe(true);
  });

  it("accepts a pre-authentication event with a null actor", () => {
    const result = AuditEventSchema.safeParse({
      ...validEvent,
      eventType: "authorization_decision",
      actorId: null,
      policyDecision: "deny",
      safeErrorCode: "UNAUTHENTICATED",
    });
    expect(result.success).toBe(true);
  });

  it("accepts a read_succeeded event with riskCategory read and no approval/grant IDs", () => {
    const result = AuditEventSchema.safeParse({
      ...validEvent,
      eventType: "read_succeeded",
      action: "list_failed_deployments",
      riskCategory: "read",
      policyDecision: "allow",
      outcome: "success",
    });
    expect(result.success).toBe(true);
  });

  it("rejects an unknown event type", () => {
    expect(AuditEventSchema.safeParse({ ...validEvent, eventType: "something_else" }).success).toBe(false);
  });

  it("rejects an unknown safe error code", () => {
    expect(AuditEventSchema.safeParse({ ...validEvent, safeErrorCode: "TOTALLY_MADE_UP" }).success).toBe(false);
  });

  it("rejects a request source outside ui/webmcp/api", () => {
    expect(AuditEventSchema.safeParse({ ...validEvent, requestSource: "cli" }).success).toBe(false);
  });

  it("rejects a missing required field", () => {
    const withoutId: Record<string, unknown> = { ...validEvent };
    delete withoutId["id"];
    expect(AuditEventSchema.safeParse(withoutId).success).toBe(false);
  });
});
