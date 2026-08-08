import { Router, type Request } from "express";
import { and, eq } from "drizzle-orm";
import {
  authorizeScope,
  redact,
  ApproveRequestBodySchema,
  ApproveResponseSchema,
  ApprovalRequestViewSchema,
  DenyRequestBodySchema,
  DenyResponseSchema,
  RequestSourceSchema,
  type RequestSource,
  type SafeErrorCode,
} from "sentinel-core";
import type { AppDeps } from "../app.js";
import type { Actor } from "../http/session.js";
import type { AuditLogger } from "../audit/audit-log.js";
import { approvalGrants, approvalRequests } from "../db/schema.js";
import { sendError } from "../http/errors.js";
import { requireSession } from "../http/session.js";

function parseRequestSource(req: Request): RequestSource {
  const header = req.get("X-Request-Source");
  return RequestSourceSchema.safeParse(header).success ? (header as RequestSource) : "api";
}

/** Express types req.params values as string | string[]; a single :id segment is always a string, but narrow rather than assume. */
function getIdParam(req: Request): string {
  const value: unknown = req.params["id"];
  return typeof value === "string" ? value : "";
}

type ApprovalRequestRow = ReturnType<typeof selectById>;

function selectById(deps: AppDeps, id: string) {
  return deps.db.select().from(approvalRequests).where(eq(approvalRequests.id, id)).get();
}

type LoadOutcome =
  | { readonly ok: true; readonly value: NonNullable<ApprovalRequestRow>; readonly correlationId: string }
  | { readonly ok: false; readonly status: number; readonly code: SafeErrorCode; readonly correlationId: string };

/**
 * There is no background job transitioning expired requests -- expiry is
 * discovered lazily, right here, the first time anything tries to act on a
 * pending request past its expiresAt. The transition to 'expired' is written
 * with the same atomic conditional UPDATE pattern used for the terminal
 * approve/deny transition below, so a request can't be expired out from
 * under a concurrent approval attempt.
 */
function loadPendingApprovalRequest(deps: AppDeps, id: string): LoadOutcome {
  const row = selectById(deps, id);
  if (!row) {
    return { ok: false, status: 404, code: "NOT_FOUND", correlationId: deps.ids.correlationId() };
  }

  if (row.status === "pending" && row.expiresAt <= deps.clock.now()) {
    deps.db
      .update(approvalRequests)
      .set({ status: "expired" })
      .where(and(eq(approvalRequests.id, id), eq(approvalRequests.status, "pending")))
      .run();
    return { ok: false, status: 409, code: "APPROVAL_REQUEST_EXPIRED", correlationId: row.correlationId };
  }

  if (row.status === "expired") {
    return { ok: false, status: 409, code: "APPROVAL_REQUEST_EXPIRED", correlationId: row.correlationId };
  }

  if (row.status !== "pending") {
    return { ok: false, status: 409, code: "APPROVAL_REQUEST_NOT_PENDING", correlationId: row.correlationId };
  }

  return { ok: true, value: row, correlationId: row.correlationId };
}

interface DecisionAuditBase {
  readonly correlationId: string;
  readonly actorId: string;
  readonly requestSource: RequestSource;
  readonly action: string;
}

function recordDecisionStep(
  auditLog: AuditLogger,
  base: DecisionAuditBase,
  fields: {
    eventType: Parameters<AuditLogger["record"]>[0]["eventType"];
    riskCategory: Parameters<AuditLogger["record"]>[0]["riskCategory"];
    targetResourceIds: string[];
    policyDecision: Parameters<AuditLogger["record"]>[0]["policyDecision"];
    approvalRequestId: string | null;
    approvalGrantId: string | null;
    outcome: Parameters<AuditLogger["record"]>[0]["outcome"];
    safeErrorCode: SafeErrorCode | null;
  },
): void {
  auditLog.record({
    ...base,
    ...fields,
    parameterHash: null,
  });
}

/**
 * Audits a load failure from loadPendingApprovalRequest, shared by approve
 * and deny so the two can't drift (deny's own failure path previously
 * skipped auditing entirely). NOT_FOUND is skipped -- a garbage ID has no
 * meaningful action context to attribute the event to. An expired request
 * gets the dedicated `approval_expired` event type (matching the brief's
 * "approval granted, denied, expired, or consumed" as distinct audit
 * categories, not just a generic policy_decision + safeErrorCode); any other
 * non-pending status (already approved/denied) has no more specific type
 * than policy_decision.
 */
function auditLoadFailure(
  auditLog: AuditLogger,
  actor: Actor,
  requestSource: RequestSource,
  idParam: string,
  loaded: Extract<LoadOutcome, { readonly ok: false }>,
): void {
  if (loaded.code === "NOT_FOUND") {
    return;
  }

  recordDecisionStep(
    auditLog,
    { correlationId: loaded.correlationId, actorId: actor.userId, requestSource, action: "approval_request" },
    {
      eventType: loaded.code === "APPROVAL_REQUEST_EXPIRED" ? "approval_expired" : "policy_decision",
      riskCategory: null,
      targetResourceIds: [idParam],
      policyDecision: "deny",
      approvalRequestId: idParam || null,
      approvalGrantId: null,
      outcome: "failure",
      safeErrorCode: loaded.code,
    },
  );
}

export function createApprovalsRouter(deps: AppDeps, auditLog: AuditLogger): Router {
  const router = Router();
  const sessionMiddleware = requireSession(deps.db, deps.clock);

  router.get("/:id", sessionMiddleware, (req, res) => {
    const row = selectById(deps, getIdParam(req));
    if (!row) {
      sendError(res, 404, "NOT_FOUND");
      return;
    }

    // Reading also lazily expires -- a reviewer opening a stale request sees
    // its true current status, not a 'pending' row that just hasn't been
    // touched since it expired.
    const outcome = loadPendingApprovalRequest(deps, row.id);
    const effectiveRow = outcome.ok ? outcome.value : (selectById(deps, row.id) ?? row);

    const view = ApprovalRequestViewSchema.parse({
      id: effectiveRow.id,
      action: effectiveRow.action,
      environment: effectiveRow.environment,
      targetId: effectiveRow.targetId,
      requestedByUserId: effectiveRow.requestedByUserId,
      riskCategory: effectiveRow.riskCategory,
      requiredScope: effectiveRow.requiredScope,
      parameters: effectiveRow.parameters,
      parameterHash: effectiveRow.parameterHash,
      impactPreview: effectiveRow.impactPreview,
      status: effectiveRow.status,
      expiresAt: effectiveRow.expiresAt,
      createdAt: effectiveRow.createdAt,
    });

    res.status(200).json(redact(view));
  });

  router.post("/:id/approve", sessionMiddleware, (req, res) => {
    const requestSource = parseRequestSource(req);
    const actor: Actor | undefined = req.actor;
    if (!actor) {
      sendError(res, 500, "INTERNAL_ERROR");
      return;
    }

    const loaded = loadPendingApprovalRequest(deps, getIdParam(req));
    if (!loaded.ok) {
      auditLoadFailure(auditLog, actor, requestSource, getIdParam(req), loaded);
      sendError(res, loaded.status, loaded.code, loaded.correlationId);
      return;
    }

    const approvalRequest = loaded.value;
    const base: DecisionAuditBase = {
      correlationId: approvalRequest.correlationId,
      actorId: actor.userId,
      requestSource,
      action: approvalRequest.action,
    };

    const parsedBody = ApproveRequestBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      recordDecisionStep(auditLog, base, {
        eventType: "validation_result",
        riskCategory: approvalRequest.riskCategory,
        targetResourceIds: [approvalRequest.targetId],
        policyDecision: null,
        approvalRequestId: approvalRequest.id,
        approvalGrantId: null,
        outcome: "failure",
        safeErrorCode: "VALIDATION_ERROR",
      });
      sendError(res, 400, "VALIDATION_ERROR", base.correlationId);
      return;
    }

    const scopeDecision = authorizeScope(actor.scopes, approvalRequest.requiredScope);
    recordDecisionStep(auditLog, base, {
      eventType: "authorization_decision",
      riskCategory: approvalRequest.riskCategory,
      targetResourceIds: [approvalRequest.targetId],
      policyDecision: scopeDecision.allowed ? "allow" : "deny",
      approvalRequestId: approvalRequest.id,
      approvalGrantId: null,
      outcome: scopeDecision.allowed ? null : "failure",
      safeErrorCode: scopeDecision.allowed ? null : scopeDecision.reasonCode,
    });
    if (!scopeDecision.allowed) {
      sendError(res, 403, scopeDecision.reasonCode, base.correlationId);
      return;
    }

    if (approvalRequest.riskCategory === "write_high" && !parsedBody.data.reason) {
      recordDecisionStep(auditLog, base, {
        eventType: "validation_result",
        riskCategory: approvalRequest.riskCategory,
        targetResourceIds: [approvalRequest.targetId],
        policyDecision: "deny",
        approvalRequestId: approvalRequest.id,
        approvalGrantId: null,
        outcome: "failure",
        safeErrorCode: "APPROVAL_REASON_REQUIRED",
      });
      sendError(res, 400, "APPROVAL_REASON_REQUIRED", base.correlationId);
      return;
    }

    // Atomic conditional transition: even though better-sqlite3's
    // synchronous execution already rules out interleaving within this
    // process, guarding the UPDATE on status='pending' is what actually
    // guarantees "approving twice yields one Grant" rather than relying on
    // there merely being no `await` between the read above and this write.
    const transition = deps.db
      .update(approvalRequests)
      .set({ status: "approved" })
      .where(and(eq(approvalRequests.id, approvalRequest.id), eq(approvalRequests.status, "pending")))
      .run();
    if (transition.changes !== 1) {
      sendError(res, 409, "APPROVAL_REQUEST_NOT_PENDING", base.correlationId);
      return;
    }

    const grantId = deps.ids.grantToken();
    const createdAt = deps.clock.now();
    const expiresAt = createdAt + deps.securityPolicy.approvalGrantExpiryMs;

    deps.db
      .insert(approvalGrants)
      .values({
        id: grantId,
        approvalRequestId: approvalRequest.id,
        approvedByUserId: actor.userId,
        parameterHash: approvalRequest.parameterHash,
        riskCategory: approvalRequest.riskCategory,
        approvalReason: parsedBody.data.reason ?? null,
        correlationId: approvalRequest.correlationId,
        expiresAt,
        consumedAt: null,
        createdAt,
      })
      .run();

    recordDecisionStep(auditLog, base, {
      eventType: "approval_granted",
      riskCategory: approvalRequest.riskCategory,
      targetResourceIds: [approvalRequest.targetId],
      policyDecision: "allow",
      approvalRequestId: approvalRequest.id,
      approvalGrantId: grantId,
      outcome: "success",
      safeErrorCode: null,
    });

    const response = ApproveResponseSchema.parse({
      correlationId: approvalRequest.correlationId,
      approvalGrantId: grantId,
      status: "approved",
      expiresAt,
    });
    res.status(201).json(redact(response));
  });

  router.post("/:id/deny", sessionMiddleware, (req, res) => {
    const requestSource = parseRequestSource(req);
    const actor: Actor | undefined = req.actor;
    if (!actor) {
      sendError(res, 500, "INTERNAL_ERROR");
      return;
    }

    const loaded = loadPendingApprovalRequest(deps, getIdParam(req));
    if (!loaded.ok) {
      auditLoadFailure(auditLog, actor, requestSource, getIdParam(req), loaded);
      sendError(res, loaded.status, loaded.code, loaded.correlationId);
      return;
    }

    const approvalRequest = loaded.value;
    const base: DecisionAuditBase = {
      correlationId: approvalRequest.correlationId,
      actorId: actor.userId,
      requestSource,
      action: approvalRequest.action,
    };

    const parsedBody = DenyRequestBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      recordDecisionStep(auditLog, base, {
        eventType: "validation_result",
        riskCategory: approvalRequest.riskCategory,
        targetResourceIds: [approvalRequest.targetId],
        policyDecision: null,
        approvalRequestId: approvalRequest.id,
        approvalGrantId: null,
        outcome: "failure",
        safeErrorCode: "VALIDATION_ERROR",
      });
      sendError(res, 400, "VALIDATION_ERROR", base.correlationId);
      return;
    }

    const scopeDecision = authorizeScope(actor.scopes, approvalRequest.requiredScope);
    recordDecisionStep(auditLog, base, {
      eventType: "authorization_decision",
      riskCategory: approvalRequest.riskCategory,
      targetResourceIds: [approvalRequest.targetId],
      policyDecision: scopeDecision.allowed ? "allow" : "deny",
      approvalRequestId: approvalRequest.id,
      approvalGrantId: null,
      outcome: scopeDecision.allowed ? null : "failure",
      safeErrorCode: scopeDecision.allowed ? null : scopeDecision.reasonCode,
    });
    if (!scopeDecision.allowed) {
      sendError(res, 403, scopeDecision.reasonCode, base.correlationId);
      return;
    }

    const transition = deps.db
      .update(approvalRequests)
      .set({ status: "denied" })
      .where(and(eq(approvalRequests.id, approvalRequest.id), eq(approvalRequests.status, "pending")))
      .run();
    if (transition.changes !== 1) {
      sendError(res, 409, "APPROVAL_REQUEST_NOT_PENDING", base.correlationId);
      return;
    }

    recordDecisionStep(auditLog, base, {
      eventType: "approval_denied",
      riskCategory: approvalRequest.riskCategory,
      targetResourceIds: [approvalRequest.targetId],
      policyDecision: "allow",
      approvalRequestId: approvalRequest.id,
      approvalGrantId: null,
      outcome: "success",
      safeErrorCode: null,
    });

    const response = DenyResponseSchema.parse({ correlationId: approvalRequest.correlationId, status: "denied" });
    res.status(200).json(redact(response));
  });

  return router;
}
