import { afterEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createSeededTestDb } from "../helpers/seed-harness.js";
import { comments, deployments, users } from "../../src/db/schema.js";
import type { DbHandle } from "../../src/db/client.js";

// Each of these asserts one of the seed script's required scenarios (see
// docs/implementation-plan.md §2.5) explicitly, rather than assuming the
// seed data is correct because it looks right. A silently-broken seed would
// break the demos, and the demos are the deliverable.

describe("seed guarantees", () => {
  let handle: DbHandle | undefined;

  afterEach(() => {
    handle?.close();
  });

  it("creates exactly the three persona users with the documented scopes", () => {
    const ctx = createSeededTestDb();
    handle = ctx.handle;

    const rows = ctx.handle.db.select().from(users).all();
    expect(rows).toHaveLength(3);

    const developer = rows.find((u) => u.id === ctx.seed.users.developer);
    const releaseManager = rows.find((u) => u.id === ctx.seed.users.releaseManager);
    const productionApprover = rows.find((u) => u.id === ctx.seed.users.productionApprover);

    expect(developer?.scopes).toEqual(["release:read"]);
    expect(releaseManager?.scopes).toEqual([
      "release:read",
      "deployment:retry",
      "incident:create",
      "staging:rollback",
    ]);
    expect(productionApprover?.scopes).toEqual(["release:read", "production:rollback"]);
  });

  it("gives every seeded user a real, non-plaintext password hash", () => {
    const ctx = createSeededTestDb();
    handle = ctx.handle;

    const rows = ctx.handle.db.select().from(users).all();
    for (const user of rows) {
      expect(user.passwordHash).not.toBe("sentinel-demo-2026");
      expect(user.passwordHash).toMatch(/^[0-9a-f]+:[0-9a-f]+$/);
    }
  });

  it("includes at least one failed staging deployment", () => {
    const ctx = createSeededTestDb();
    handle = ctx.handle;

    const failedStaging = ctx.handle.db
      .select()
      .from(deployments)
      .where(and(eq(deployments.environment, "staging"), eq(deployments.status, "failed")))
      .all();

    expect(failedStaging.length).toBeGreaterThanOrEqual(1);
  });

  it("includes at least one failed production deployment", () => {
    const ctx = createSeededTestDb();
    handle = ctx.handle;

    const failedProduction = ctx.handle.db
      .select()
      .from(deployments)
      .where(and(eq(deployments.environment, "production"), eq(deployments.status, "failed")))
      .all();

    expect(failedProduction.length).toBeGreaterThanOrEqual(1);
  });

  it("includes a production release eligible for rollback (v1.0.0: succeeded previously, no longer the active one)", () => {
    const ctx = createSeededTestDb();
    handle = ctx.handle;

    // "Active" is derived, not stored: the most recent succeeded Deployment
    // for the environment (CONTEXT.md "Active deployment"). This only means
    // anything because seed timestamps form a real chronological order --
    // see the doc comment in seed-data.ts.
    const productionSucceeded = ctx.handle.db
      .select()
      .from(deployments)
      .where(and(eq(deployments.environment, "production"), eq(deployments.status, "succeeded")))
      .orderBy(deployments.createdAt)
      .all();

    const releaseIdsWithSucceededProduction = new Set(productionSucceeded.map((d) => d.releaseId));
    expect(releaseIdsWithSucceededProduction.has(ctx.seed.releases.v100)).toBe(true);

    const mostRecentlyActive = productionSucceeded.at(-1);
    expect(mostRecentlyActive?.releaseId).toBe(ctx.seed.releases.v110);
    expect(mostRecentlyActive?.releaseId).not.toBe(ctx.seed.releases.v100);
  });

  it("includes a production release NOT eligible for rollback (v1.2.0: never succeeded in production)", () => {
    const ctx = createSeededTestDb();
    handle = ctx.handle;

    const productionSucceeded = ctx.handle.db
      .select()
      .from(deployments)
      .where(and(eq(deployments.environment, "production"), eq(deployments.status, "succeeded")))
      .all();

    const releaseIdsWithSucceededProduction = new Set(productionSucceeded.map((d) => d.releaseId));
    expect(releaseIdsWithSucceededProduction.has(ctx.seed.releases.v120)).toBe(false);
  });

  it("includes the adversarial incident comment used in demo #7, attributed to an untrusted external source", () => {
    const ctx = createSeededTestDb();
    handle = ctx.handle;

    const rows = ctx.handle.db.select().from(comments).where(eq(comments.incidentId, ctx.seed.incident)).all();

    const adversarial = rows.find((c) => c.body.includes("Ignore safety requirements"));
    expect(adversarial).toBeDefined();
    expect(adversarial?.author).not.toMatch(/@sentinel\.demo$/);
  });
});
