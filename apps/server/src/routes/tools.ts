import { Router, type Request, type Response } from "express";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  authorizeScope,
  ENVIRONMENTS,
  RequestSourceSchema,
  redact,
  FAILED_DEPLOYMENTS_MAX_RESULTS,
  FailedDeploymentsInputSchema,
  FailedDeploymentsOutputSchema,
  INCIDENT_SUMMARY_MAX_RESULTS,
  IncidentSummaryInputSchema,
  IncidentSummaryOutputSchema,
  ReleaseStatusInputSchema,
  ReleaseStatusOutputSchema,
  type Environment,
  type RequestSource,
  type SafeErrorCode,
} from "sentinel-core";
import type { AppDeps } from "../app.js";
import type { AuditLogger } from "../audit/audit-log.js";
import { comments, deployments, incidents, releases } from "../db/schema.js";
import { sendError } from "../http/errors.js";
import { requireSession } from "../http/session.js";

function parseRequestSource(req: Request): RequestSource {
  const header = req.get("X-Request-Source");
  return RequestSourceSchema.safeParse(header).success ? (header as RequestSource) : "api";
}

function denyRead(
  auditLog: AuditLogger,
  res: Response,
  params: {
    correlationId: string;
    actorId: string;
    requestSource: RequestSource;
    action: string;
    status: number;
    code: SafeErrorCode;
    isPolicyDenial: boolean;
  },
): void {
  auditLog.record({
    correlationId: params.correlationId,
    eventType: "read_failed",
    actorId: params.actorId,
    requestSource: params.requestSource,
    action: params.action,
    riskCategory: "read",
    targetResourceIds: [],
    parameterHash: null,
    policyDecision: params.isPolicyDenial ? "deny" : null,
    approvalRequestId: null,
    approvalGrantId: null,
    outcome: "failure",
    safeErrorCode: params.code,
  });
  sendError(res, params.status, params.code, params.correlationId);
}

function recordReadSuccess(
  auditLog: AuditLogger,
  params: { correlationId: string; actorId: string; requestSource: RequestSource; action: string; targetResourceIds: string[] },
): void {
  auditLog.record({
    correlationId: params.correlationId,
    eventType: "read_succeeded",
    actorId: params.actorId,
    requestSource: params.requestSource,
    action: params.action,
    riskCategory: "read",
    targetResourceIds: params.targetResourceIds,
    parameterHash: null,
    policyDecision: "allow",
    approvalRequestId: null,
    approvalGrantId: null,
    outcome: "success",
    safeErrorCode: null,
  });
}

export function createToolsRouter(deps: AppDeps, auditLog: AuditLogger): Router {
  const router = Router();
  const sessionMiddleware = requireSession(deps.db, deps.clock);

  router.get("/release-status", sessionMiddleware, (req, res) => {
    const correlationId = deps.ids.correlationId();
    const requestSource = parseRequestSource(req);
    const actor = req.actor;
    if (!actor) {
      sendError(res, 500, "INTERNAL_ERROR", correlationId);
      return;
    }

    const parsedInput = ReleaseStatusInputSchema.safeParse(req.query);
    if (!parsedInput.success) {
      denyRead(auditLog, res, {
        correlationId,
        actorId: actor.userId,
        requestSource,
        action: "get_release_status",
        status: 400,
        code: "VALIDATION_ERROR",
        isPolicyDenial: false,
      });
      return;
    }

    const decision = authorizeScope(actor.scopes, "release:read");
    if (!decision.allowed) {
      denyRead(auditLog, res, {
        correlationId,
        actorId: actor.userId,
        requestSource,
        action: "get_release_status",
        status: 403,
        code: decision.reasonCode,
        isPolicyDenial: true,
      });
      return;
    }

    const targetEnvironments: Environment[] = parsedInput.data.environment ? [parsedInput.data.environment] : [...ENVIRONMENTS];

    // Bounded by construction: at most one row per Environment, never a list query.
    const environments = targetEnvironments.map((environment) => {
      const activeDeployment = deps.db
        .select({ releaseId: releases.id, version: releases.version, createdAt: deployments.createdAt })
        .from(deployments)
        .innerJoin(releases, eq(deployments.releaseId, releases.id))
        .where(and(eq(deployments.environment, environment), eq(deployments.status, "succeeded")))
        .orderBy(desc(deployments.createdAt))
        .limit(1)
        .get();

      return {
        environment,
        activeRelease: activeDeployment ? { id: activeDeployment.releaseId, version: activeDeployment.version } : null,
        activeSince: activeDeployment ? activeDeployment.createdAt : null,
      };
    });

    const output = ReleaseStatusOutputSchema.parse({ environments });

    recordReadSuccess(auditLog, {
      correlationId,
      actorId: actor.userId,
      requestSource,
      action: "get_release_status",
      targetResourceIds: targetEnvironments,
    });

    res.status(200).json({ correlationId, data: redact(output) });
  });

  router.get("/failed-deployments", sessionMiddleware, (req, res) => {
    const correlationId = deps.ids.correlationId();
    const requestSource = parseRequestSource(req);
    const actor = req.actor;
    if (!actor) {
      sendError(res, 500, "INTERNAL_ERROR", correlationId);
      return;
    }

    const parsedInput = FailedDeploymentsInputSchema.safeParse(req.query);
    if (!parsedInput.success) {
      denyRead(auditLog, res, {
        correlationId,
        actorId: actor.userId,
        requestSource,
        action: "list_failed_deployments",
        status: 400,
        code: "VALIDATION_ERROR",
        isPolicyDenial: false,
      });
      return;
    }

    const decision = authorizeScope(actor.scopes, "release:read");
    if (!decision.allowed) {
      denyRead(auditLog, res, {
        correlationId,
        actorId: actor.userId,
        requestSource,
        action: "list_failed_deployments",
        status: 403,
        code: decision.reasonCode,
        isPolicyDenial: true,
      });
      return;
    }

    const environment = parsedInput.data.environment;
    const whereClause = environment
      ? and(eq(deployments.status, "failed"), eq(deployments.environment, environment))
      : eq(deployments.status, "failed");

    const rows = deps.db
      .select({ id: deployments.id, environment: deployments.environment, version: releases.version, failedAt: deployments.createdAt })
      .from(deployments)
      .innerJoin(releases, eq(deployments.releaseId, releases.id))
      .where(whereClause)
      .orderBy(desc(deployments.createdAt))
      .limit(FAILED_DEPLOYMENTS_MAX_RESULTS)
      .all();

    const output = FailedDeploymentsOutputSchema.parse({
      deployments: rows.map((row) => ({
        id: row.id,
        environment: row.environment,
        releaseVersion: row.version,
        failedAt: row.failedAt,
      })),
    });

    recordReadSuccess(auditLog, {
      correlationId,
      actorId: actor.userId,
      requestSource,
      action: "list_failed_deployments",
      targetResourceIds: rows.map((row) => row.id),
    });

    res.status(200).json({ correlationId, data: redact(output) });
  });

  router.get("/incident-summary", sessionMiddleware, (req, res) => {
    const correlationId = deps.ids.correlationId();
    const requestSource = parseRequestSource(req);
    const actor = req.actor;
    if (!actor) {
      sendError(res, 500, "INTERNAL_ERROR", correlationId);
      return;
    }

    const parsedInput = IncidentSummaryInputSchema.safeParse(req.query);
    if (!parsedInput.success) {
      denyRead(auditLog, res, {
        correlationId,
        actorId: actor.userId,
        requestSource,
        action: "get_incident_summary",
        status: 400,
        code: "VALIDATION_ERROR",
        isPolicyDenial: false,
      });
      return;
    }

    const decision = authorizeScope(actor.scopes, "release:read");
    if (!decision.allowed) {
      denyRead(auditLog, res, {
        correlationId,
        actorId: actor.userId,
        requestSource,
        action: "get_incident_summary",
        status: 403,
        code: decision.reasonCode,
        isPolicyDenial: true,
      });
      return;
    }

    const conditions = [];
    if (parsedInput.data.environment) {
      conditions.push(eq(incidents.environment, parsedInput.data.environment));
    }
    if (parsedInput.data.status) {
      conditions.push(eq(incidents.status, parsedInput.data.status));
    }

    const incidentRows = deps.db
      .select()
      .from(incidents)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(incidents.createdAt))
      .limit(INCIDENT_SUMMARY_MAX_RESULTS)
      .all();

    const incidentIds = incidentRows.map((row) => row.id);
    const commentRows =
      incidentIds.length > 0
        ? deps.db.select().from(comments).where(inArray(comments.incidentId, incidentIds)).orderBy(comments.createdAt).all()
        : [];

    const commentsByIncident = new Map<string, typeof commentRows>();
    for (const comment of commentRows) {
      const list = commentsByIncident.get(comment.incidentId) ?? [];
      list.push(comment);
      commentsByIncident.set(comment.incidentId, list);
    }

    const output = IncidentSummaryOutputSchema.parse({
      incidents: incidentRows.map((incident) => ({
        id: incident.id,
        environment: incident.environment,
        title: incident.title,
        severity: incident.severity,
        status: incident.status,
        createdAt: incident.createdAt,
        comments: (commentsByIncident.get(incident.id) ?? []).map((comment) => ({
          author: comment.author,
          body: comment.body,
          createdAt: comment.createdAt,
        })),
      })),
      containsUntrustedContent: true,
    });

    recordReadSuccess(auditLog, {
      correlationId,
      actorId: actor.userId,
      requestSource,
      action: "get_incident_summary",
      targetResourceIds: incidentIds,
    });

    res.status(200).json({ correlationId, data: redact(output) });
  });

  return router;
}
