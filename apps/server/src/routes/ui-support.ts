import { Router } from "express";
import { asc, eq, sql } from "drizzle-orm";
import {
  authorizeScope,
  redact,
  AuditTraceQuerySchema,
  AuditTraceResponseSchema,
  ReleasesListResponseSchema,
} from "sentinel-core";
import type { AppDeps } from "../app.js";
import { auditEvents, releases } from "../db/schema.js";
import { sendError } from "../http/errors.js";
import { requireSession } from "../http/session.js";

/**
 * Endpoints the web UI needs that are NOT among the brief's six tools and
 * are never registered with WebMCP (Phase 9) -- a release listing for the
 * rollback picker, and the audit-trace-by-correlation-ID view the brief
 * requires the demo app to provide. Both are gated on release:read, the same
 * baseline every seeded persona holds, matching this demo's read-transparency
 * posture (see ADR-0001 "show but disable").
 */
export function createUiSupportRouter(deps: AppDeps): Router {
  const router = Router();
  const sessionMiddleware = requireSession(deps.db, deps.clock);

  router.get("/releases", sessionMiddleware, (req, res) => {
    const actor = req.actor;
    if (!actor) {
      sendError(res, 500, "INTERNAL_ERROR");
      return;
    }

    const decision = authorizeScope(actor.scopes, "release:read");
    if (!decision.allowed) {
      sendError(res, 403, decision.reasonCode);
      return;
    }

    const rows = deps.db.select().from(releases).orderBy(asc(releases.version)).all();
    const response = ReleasesListResponseSchema.parse({
      releases: rows.map((row) => ({ id: row.id, version: row.version, createdAt: row.createdAt })),
    });

    res.status(200).json(redact(response));
  });

  router.get("/audit", sessionMiddleware, (req, res) => {
    const actor = req.actor;
    if (!actor) {
      sendError(res, 500, "INTERNAL_ERROR");
      return;
    }

    const decision = authorizeScope(actor.scopes, "release:read");
    if (!decision.allowed) {
      sendError(res, 403, decision.reasonCode);
      return;
    }

    const parsedQuery = AuditTraceQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      sendError(res, 400, "VALIDATION_ERROR");
      return;
    }

    // occurredAt alone is not a reliable order -- see the same note on
    // apps/server/test/helpers/harness.ts's auditTrace(). This endpoint needs
    // the identical tiebreaker, or a UI's trace could render out of order.
    const rows = deps.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.correlationId, parsedQuery.data.correlationId))
      .orderBy(sql`occurred_at ASC, rowid ASC`)
      .all();

    const response = AuditTraceResponseSchema.parse({ correlationId: parsedQuery.data.correlationId, events: rows });
    res.status(200).json(redact(response));
  });

  return router;
}
