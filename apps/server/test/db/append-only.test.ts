import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createDb, type DbHandle } from "../../src/db/client.js";
import { auditEvents } from "../../src/db/schema.js";

const sampleEvent = {
  id: "audit-1",
  correlationId: "corr-1",
  eventType: "action_requested" as const,
  occurredAt: 1_700_000_000_000,
  actorId: null,
  requestSource: "api" as const,
  action: "deployment_retry",
  riskCategory: null,
  targetResourceIds: ["deployment-1"],
  parameterHash: null,
  policyDecision: null,
  approvalRequestId: null,
  approvalGrantId: null,
  outcome: null,
  safeErrorCode: null,
};

describe("audit_events append-only enforcement", () => {
  let handle: DbHandle | undefined;

  afterEach(() => {
    handle?.close();
  });

  it("allows INSERT", () => {
    handle = createDb(":memory:");
    expect(() => handle?.db.insert(auditEvents).values(sampleEvent).run()).not.toThrow();
  });

  it("rejects UPDATE at the database level, not just in application code", () => {
    handle = createDb(":memory:");
    handle.db.insert(auditEvents).values(sampleEvent).run();

    expect(() =>
      handle?.db.update(auditEvents).set({ outcome: "success" }).where(eq(auditEvents.id, "audit-1")).run(),
    ).toThrow(/append-only/i);

    const row = handle.db.select().from(auditEvents).where(eq(auditEvents.id, "audit-1")).get();
    expect(row?.outcome).toBeNull();
  });

  it("rejects DELETE at the database level, not just in application code", () => {
    handle = createDb(":memory:");
    handle.db.insert(auditEvents).values(sampleEvent).run();

    expect(() => handle?.db.delete(auditEvents).where(eq(auditEvents.id, "audit-1")).run()).toThrow(
      /append-only/i,
    );

    const row = handle.db.select().from(auditEvents).where(eq(auditEvents.id, "audit-1")).get();
    expect(row).toBeDefined();
  });
});
