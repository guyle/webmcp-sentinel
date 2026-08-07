import type { Express } from "express";
import request, { type Agent } from "supertest";
import { eq, sql } from "drizzle-orm";
import { AuditEventSchema, DEFAULT_SECURITY_POLICY_CONFIG, type AuditEvent } from "sentinel-core";
import { createApp, type AppDeps } from "../../src/app.js";
import { createDb, type DbHandle } from "../../src/db/client.js";
import { auditEvents } from "../../src/db/schema.js";
import { DEMO_PASSWORD, seedDatabase, type SeedResult } from "../../src/seed/seed-data.js";
import { FakeClock } from "./fake-clock.js";
import { SeqIdGenerator } from "./seq-id-generator.js";

export const TRUSTED_ORIGIN = "http://localhost:5173";

export interface TestHarness {
  readonly app: Express;
  readonly db: DbHandle;
  readonly clock: FakeClock;
  readonly ids: SeqIdGenerator;
  readonly seed: SeedResult;
  /** Logs in as the given seeded user (by email) via the real login endpoint and returns an agent carrying the session cookie. */
  as(email: string): Promise<Agent>;
  /** Ordered audit trail for one correlation ID -- validated through AuditEventSchema, not merely cast. */
  auditTrace(correlationId: string): AuditEvent[];
  close(): void;
}

/**
 * Every server test uses this and nothing else -- see
 * docs/implementation-plan.md §1.2. Fresh in-memory SQLite per call, built
 * via the real createApp(deps) factory, never a shared/module-level app.
 */
export function createTestApp(overrides: Partial<AppDeps> = {}): TestHarness {
  const dbHandle = createDb(":memory:");
  const clock = new FakeClock();
  const ids = new SeqIdGenerator();
  const seed = seedDatabase(dbHandle.db, clock, ids);

  const deps: AppDeps = {
    db: dbHandle.db,
    clock,
    ids,
    trustedOrigin: TRUSTED_ORIGIN,
    cookieSecure: false,
    securityPolicy: DEFAULT_SECURITY_POLICY_CONFIG,
    ...overrides,
  };

  const app = createApp(deps);

  async function as(email: string): Promise<Agent> {
    const agent = request.agent(app);
    await agent
      .post("/api/auth/login")
      .set("Origin", deps.trustedOrigin)
      .set("Sec-Fetch-Site", "same-origin")
      .send({ email, password: DEMO_PASSWORD })
      .expect(200);
    return agent;
  }

  function auditTrace(correlationId: string): AuditEvent[] {
    // occurredAt alone is not a reliable order: FakeClock does not
    // auto-advance, so several events from one write pipeline can share the
    // exact same timestamp. SQLite's implicit rowid (verified to increase
    // strictly with insertion order, even for a TEXT PRIMARY KEY table) is
    // the tiebreaker -- the same class of ordering bug caught in Phase 2's
    // seed timeline, this time in event ordering rather than deployment history.
    const rows = dbHandle.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.correlationId, correlationId))
      .orderBy(sql`occurred_at ASC, rowid ASC`)
      .all();

    return AuditEventSchema.array().parse(rows);
  }

  return { app, db: dbHandle, clock, ids, seed, as, auditTrace, close: () => dbHandle.close() };
}
