import { Router } from "express";
import { asc, eq, sql } from "drizzle-orm";
import {
  authorizeScope,
  redact,
  AuditRecentResponseSchema,
  AuditTraceQuerySchema,
  AuditTraceResponseSchema,
  ReleasesListResponseSchema,
} from "sentinel-core";
import type { AppDeps } from "../app.js";
import { auditEvents, releases } from "../db/schema.js";
import { sendError } from "../http/errors.js";
import { requireSession } from "../http/session.js";

/** Bounded like every other read surface (see the LIMIT on the read tools): the number of traces summarized, and the number of raw rows scanned to build them. */
const RECENT_TRACE_LIMIT = 20;
const RECENT_TRACE_SCAN_LIMIT = 1000;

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

  // Registered before "/audit" so Express matches the literal segment rather
  // than treating it as part of the broader audit route's query handling.
  router.get("/audit/recent", sessionMiddleware, (req, res) => {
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

    // Grouped in application code rather than SQL: the aggregate this needs
    // (an outcome derived by precedence across a correlation's events, not a
    // plain MAX/COUNT) is clearer as an explicit fold, and the scan is
    // bounded above so it stays O(constant) regardless of table growth.
    const rows = deps.db
      .select()
      .from(auditEvents)
      .orderBy(sql`occurred_at DESC, rowid DESC`)
      .limit(RECENT_TRACE_SCAN_LIMIT)
      .all();

    const grouped = new Map<string, { action: string; startedAt: number; eventCount: number; failed: boolean; succeeded: boolean; requestSource: string }>();
    for (const row of rows) {
      const existing = grouped.get(row.correlationId);
      if (existing) {
        existing.eventCount += 1;
        existing.startedAt = Math.min(existing.startedAt, row.occurredAt);
        existing.failed ||= row.outcome === "failure";
        existing.succeeded ||= row.outcome === "success";
        continue;
      }
      grouped.set(row.correlationId, {
        action: row.action,
        startedAt: row.occurredAt,
        eventCount: 1,
        failed: row.outcome === "failure",
        succeeded: row.outcome === "success",
        requestSource: row.requestSource,
      });
    }

    const traces = Array.from(grouped.entries())
      .sort((a, b) => b[1].startedAt - a[1].startedAt)
      .slice(0, RECENT_TRACE_LIMIT)
      .map(([correlationId, summary]) => ({
        correlationId,
        action: summary.action,
        startedAt: summary.startedAt,
        eventCount: summary.eventCount,
        outcome: summary.failed ? "failure" : summary.succeeded ? "success" : "pending",
        requestSource: summary.requestSource,
      }));

    res.status(200).json(redact(AuditRecentResponseSchema.parse({ traces })));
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
