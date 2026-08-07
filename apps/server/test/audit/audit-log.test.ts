import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createDb, type DbHandle } from "../../src/db/client.js";
import { createAuditLogger } from "../../src/audit/audit-log.js";
import { auditEvents, users } from "../../src/db/schema.js";
import { FakeClock } from "../helpers/fake-clock.js";
import { SeqIdGenerator } from "../helpers/seq-id-generator.js";

describe("AuditLogger", () => {
  let handle: DbHandle | undefined;

  afterEach(() => {
    handle?.close();
  });

  it("stamps id from IdGenerator and occurredAt from Clock, not from ambient Date/crypto", () => {
    handle = createDb(":memory:");
    const clock = new FakeClock(1_700_000_000_000);
    const ids = new SeqIdGenerator();
    const logger = createAuditLogger(handle.db, clock, ids);

    logger.record({
      correlationId: "corr-1",
      eventType: "read_succeeded",
      actorId: null,
      requestSource: "api",
      action: "list_failed_deployments",
      riskCategory: "read",
      targetResourceIds: [],
      parameterHash: null,
      policyDecision: "allow",
      approvalRequestId: null,
      approvalGrantId: null,
      outcome: "success",
      safeErrorCode: null,
    });

    const row = handle.db.select().from(auditEvents).where(eq(auditEvents.correlationId, "corr-1")).get();
    expect(row?.id).toBe("uuid-1");
    expect(row?.occurredAt).toBe(1_700_000_000_000);
  });

  it("appends multiple events for the same correlation ID in call order", () => {
    handle = createDb(":memory:");
    const clock = new FakeClock();
    const ids = new SeqIdGenerator();
    const logger = createAuditLogger(handle.db, clock, ids);

    const base = {
      correlationId: "corr-2",
      requestSource: "api" as const,
      action: "deployment_retry",
      riskCategory: "write_low" as const,
      targetResourceIds: ["deployment-1"],
      parameterHash: null,
      approvalRequestId: null,
      approvalGrantId: null,
      safeErrorCode: null,
    };

    logger.record({ ...base, eventType: "action_requested", actorId: null, policyDecision: null, outcome: null });
    clock.advance(10);
    logger.record({ ...base, eventType: "authorization_decision", actorId: null, policyDecision: "allow", outcome: null });

    const rows = handle.db.select().from(auditEvents).where(eq(auditEvents.correlationId, "corr-2")).all();
    expect(rows.map((r) => r.eventType)).toEqual(["action_requested", "authorization_decision"]);
    expect(rows[0]?.occurredAt).toBeLessThan(rows[1]?.occurredAt ?? 0);
  });

  it("rejects an invalid event via schema validation before it ever reaches the database", () => {
    handle = createDb(":memory:");
    const logger = createAuditLogger(handle.db, new FakeClock(), new SeqIdGenerator());

    expect(() =>
      logger.record({
        correlationId: "corr-3",
        // @ts-expect-error -- deliberately invalid to prove schema validation runs before insert
        eventType: "not_a_real_event_type",
        actorId: null,
        requestSource: "api",
        action: "list_failed_deployments",
        riskCategory: "read",
        targetResourceIds: [],
        parameterHash: null,
        policyDecision: null,
        approvalRequestId: null,
        approvalGrantId: null,
        outcome: null,
        safeErrorCode: null,
      }),
    ).toThrow();

    expect(handle.db.select().from(auditEvents).all()).toHaveLength(0);
  });

  it("respects the audit_events actorId foreign key (a nonexistent user is rejected)", () => {
    handle = createDb(":memory:");
    const logger = createAuditLogger(handle.db, new FakeClock(), new SeqIdGenerator());

    expect(() =>
      logger.record({
        correlationId: "corr-4",
        eventType: "read_succeeded",
        actorId: "does-not-exist",
        requestSource: "api",
        action: "list_failed_deployments",
        riskCategory: "read",
        targetResourceIds: [],
        parameterHash: null,
        policyDecision: "allow",
        approvalRequestId: null,
        approvalGrantId: null,
        outcome: "success",
        safeErrorCode: null,
      }),
    ).toThrow();

    expect(handle.db.select().from(users).all()).toHaveLength(0);
  });
});
