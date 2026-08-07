import { Router, type Request, type Response } from "express";
import { and, eq, isNull } from "drizzle-orm";
import {
  authorizeScope,
  computeBindingHash,
  getActionRule,
  redact,
  RequestSourceSchema,
  DeploymentRetryImpactPreviewSchema,
  IncidentCreationImpactPreviewSchema,
  PrepareDeploymentRetryInputSchema,
  PrepareIncidentCreationInputSchema,
  PrepareReleaseRollbackInputSchema,
  PrepareResponseSchema,
  ReleaseRollbackImpactPreviewSchema,
  ExecuteDeploymentRetryInputSchema,
  ExecuteReleaseRollbackInputSchema,
  ExecuteIncidentCreationInputSchema,
  ExecuteResponseSchema,
  type Environment,
  type RequestSource,
  type SafeErrorCode,
  type WriteAction,
} from "sentinel-core";
import type { AppDeps } from "../app.js";
import type { Actor } from "../http/session.js";
import type { AuditLogger } from "../audit/audit-log.js";
import { approvalGrants, approvalRequests, deployments, idempotencyRecords, incidents, releases } from "../db/schema.js";
import { sendError } from "../http/errors.js";
import { requireSession } from "../http/session.js";

function parseRequestSource(req: Request): RequestSource {
  const header = req.get("X-Request-Source");
  return RequestSourceSchema.safeParse(header).success ? (header as RequestSource) : "api";
}

type PrepareOutcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly status: number; readonly code: SafeErrorCode };

// ---------------------------------------------------------------------------
// Rollback eligibility -- shared between prepare (builds the preview) and
// execute (re-validates; the same eligibility could have changed since
// approval if another rollback or retry landed in the meantime). One
// implementation so the two can't drift apart.
// ---------------------------------------------------------------------------

interface RollbackEligibility {
  readonly targetRelease: { id: string; version: string };
  readonly currentActiveRelease: { id: string; version: string } | null;
  readonly targetReleaseLastSucceededAt: number;
}

function resolveRollbackEligibility(deps: AppDeps, releaseId: string, environment: Environment): PrepareOutcome<RollbackEligibility> {
  const targetRelease = deps.db.select().from(releases).where(eq(releases.id, releaseId)).get();
  if (!targetRelease) {
    return { ok: false, status: 404, code: "NOT_FOUND" };
  }

  // Rollback eligibility (CONTEXT.md): a prior succeeded Deployment on this
  // Environment, and not the currently active Release there.
  const succeededDeploymentsForEnvironment = deps.db
    .select()
    .from(deployments)
    .where(eq(deployments.environment, environment))
    .all()
    .filter((d) => d.status === "succeeded")
    .sort((a, b) => a.createdAt - b.createdAt);

  const targetReleaseDeployment = succeededDeploymentsForEnvironment.find((d) => d.releaseId === targetRelease.id);
  if (!targetReleaseDeployment) {
    return { ok: false, status: 409, code: "INVALID_STATE_TRANSITION" };
  }

  const activeDeployment = succeededDeploymentsForEnvironment.at(-1);
  if (activeDeployment && activeDeployment.releaseId === targetRelease.id) {
    return { ok: false, status: 409, code: "INVALID_STATE_TRANSITION" };
  }

  const currentActiveRelease = activeDeployment
    ? deps.db.select().from(releases).where(eq(releases.id, activeDeployment.releaseId)).get()
    : undefined;

  return {
    ok: true,
    value: {
      targetRelease: { id: targetRelease.id, version: targetRelease.version },
      currentActiveRelease: currentActiveRelease ? { id: currentActiveRelease.id, version: currentActiveRelease.version } : null,
      targetReleaseLastSucceededAt: targetReleaseDeployment.createdAt,
    },
  };
}

// ---------------------------------------------------------------------------
// Retry eligibility -- shared between prepare and execute for the same
// reason as rollback eligibility above.
//
// status='failed' on the deployment's OWN row is not, by itself, sufficient:
// deployments are append-only (CONTEXT.md), so a successful retry creates a
// NEW row rather than mutating the original failed one -- meaning the
// original row reports status='failed' forever, even after being
// successfully retried. Without the "still the most recent attempt" check
// below, the same failed deployment could be retried an unbounded number of
// times after it had already been fixed. Caught by security-matrix.test.ts
// Row 11 (an execute-time re-validation scenario), not assumed correct.
// ---------------------------------------------------------------------------

interface RetryEligibility {
  readonly deployment: { readonly id: string; readonly releaseId: string; readonly environment: Environment; readonly createdAt: number };
  readonly release: { readonly id: string; readonly version: string };
}

function resolveRetryEligibility(deps: AppDeps, deploymentId: string): PrepareOutcome<RetryEligibility> {
  const deployment = deps.db.select().from(deployments).where(eq(deployments.id, deploymentId)).get();
  if (!deployment) {
    return { ok: false, status: 404, code: "NOT_FOUND" };
  }
  if (deployment.status !== "failed") {
    return { ok: false, status: 409, code: "INVALID_STATE_TRANSITION" };
  }

  const sameTarget = deps.db
    .select()
    .from(deployments)
    .where(and(eq(deployments.releaseId, deployment.releaseId), eq(deployments.environment, deployment.environment)))
    .all();
  const mostRecent = sameTarget.reduce((latest, candidate) => (candidate.createdAt > latest.createdAt ? candidate : latest));
  if (mostRecent.id !== deployment.id) {
    return { ok: false, status: 409, code: "INVALID_STATE_TRANSITION" };
  }

  const release = deps.db.select().from(releases).where(eq(releases.id, deployment.releaseId)).get();
  if (!release) {
    return { ok: false, status: 500, code: "INTERNAL_ERROR" };
  }

  return { ok: true, value: { deployment, release: { id: release.id, version: release.version } } };
}

// ---------------------------------------------------------------------------
// Prepare pipeline (Phase 5)
// ---------------------------------------------------------------------------

interface PrepareResolution {
  readonly environment: Environment;
  readonly targetId: string;
}

interface PrepareFlowConfig<TInput> {
  readonly deps: AppDeps;
  readonly auditLog: AuditLogger;
  readonly req: Request;
  readonly res: Response;
  readonly action: WriteAction;
  readonly inputSchema: { safeParse: (value: unknown) => { success: true; data: TInput } | { success: false } };
  /** Look up the resource this action targets (may not exist -> NOT_FOUND) and the environment its risk rule is evaluated against. */
  resolveTarget(input: TInput): PrepareOutcome<PrepareResolution>;
  /** Once risk rule + scope are confirmed, validate the resource's current state and build the deterministic preview + canonical parameters. */
  checkStateAndBuildPreview(
    input: TInput,
    resolution: PrepareResolution,
  ): PrepareOutcome<{ parameters: Record<string, unknown>; preview: Record<string, unknown> }>;
}

/**
 * Shared shape for all three prepare_* routes: request -> validate input ->
 * resolve target + risk rule -> authorize -> validate resource state ->
 * create ApprovalRequest -> respond. Each of the five audit event types the
 * brief names for this pipeline is its own row (see
 * docs/implementation-plan.md and CONTEXT.md "Audit Event") -- unlike reads,
 * which collapse to one terminal event, because these stages genuinely
 * happen at meaningfully different points with different named categories.
 */
function runPrepareFlow<TInput>(config: PrepareFlowConfig<TInput>): void {
  const { deps, auditLog, req, res, action } = config;
  const correlationId = deps.ids.correlationId();
  const requestSource = parseRequestSource(req);
  const actor: Actor | undefined = req.actor;

  if (!actor) {
    sendError(res, 500, "INTERNAL_ERROR", correlationId);
    return;
  }

  const base = { correlationId, actorId: actor.userId, requestSource, action };

  auditLog.record({
    ...base,
    eventType: "action_requested",
    riskCategory: null,
    targetResourceIds: [],
    parameterHash: null,
    policyDecision: null,
    approvalRequestId: null,
    approvalGrantId: null,
    outcome: null,
    safeErrorCode: null,
  });

  const parsedInput = config.inputSchema.safeParse(req.body);
  if (!parsedInput.success) {
    auditLog.record({
      ...base,
      eventType: "validation_result",
      riskCategory: null,
      targetResourceIds: [],
      parameterHash: null,
      policyDecision: null,
      approvalRequestId: null,
      approvalGrantId: null,
      outcome: "failure",
      safeErrorCode: "VALIDATION_ERROR",
    });
    sendError(res, 400, "VALIDATION_ERROR", correlationId);
    return;
  }

  const resolution = config.resolveTarget(parsedInput.data);
  if (!resolution.ok) {
    auditLog.record({
      ...base,
      eventType: "validation_result",
      riskCategory: null,
      targetResourceIds: [],
      parameterHash: null,
      policyDecision: null,
      approvalRequestId: null,
      approvalGrantId: null,
      outcome: "failure",
      safeErrorCode: resolution.code,
    });
    sendError(res, resolution.status, resolution.code, correlationId);
    return;
  }

  auditLog.record({
    ...base,
    eventType: "validation_result",
    riskCategory: null,
    targetResourceIds: [resolution.value.targetId],
    parameterHash: null,
    policyDecision: null,
    approvalRequestId: null,
    approvalGrantId: null,
    outcome: "success",
    safeErrorCode: null,
  });

  const { environment, targetId } = resolution.value;
  const rule = getActionRule(action, environment);
  if (!rule) {
    auditLog.record({
      ...base,
      eventType: "policy_decision",
      riskCategory: null,
      targetResourceIds: [targetId],
      parameterHash: null,
      policyDecision: "deny",
      approvalRequestId: null,
      approvalGrantId: null,
      outcome: "failure",
      safeErrorCode: "ACTION_NOT_ALLOWED",
    });
    sendError(res, 422, "ACTION_NOT_ALLOWED", correlationId);
    return;
  }

  const scopeDecision = authorizeScope(actor.scopes, rule.requiredScope);
  auditLog.record({
    ...base,
    eventType: "authorization_decision",
    riskCategory: rule.riskCategory,
    targetResourceIds: [targetId],
    parameterHash: null,
    policyDecision: scopeDecision.allowed ? "allow" : "deny",
    approvalRequestId: null,
    approvalGrantId: null,
    outcome: scopeDecision.allowed ? null : "failure",
    safeErrorCode: scopeDecision.allowed ? null : scopeDecision.reasonCode,
  });
  if (!scopeDecision.allowed) {
    sendError(res, 403, scopeDecision.reasonCode, correlationId);
    return;
  }

  const stateCheck = config.checkStateAndBuildPreview(parsedInput.data, resolution.value);
  if (!stateCheck.ok) {
    auditLog.record({
      ...base,
      eventType: "policy_decision",
      riskCategory: rule.riskCategory,
      targetResourceIds: [targetId],
      parameterHash: null,
      policyDecision: "deny",
      approvalRequestId: null,
      approvalGrantId: null,
      outcome: "failure",
      safeErrorCode: stateCheck.code,
    });
    sendError(res, stateCheck.status, stateCheck.code, correlationId);
    return;
  }

  auditLog.record({
    ...base,
    eventType: "policy_decision",
    riskCategory: rule.riskCategory,
    targetResourceIds: [targetId],
    parameterHash: null,
    policyDecision: "allow",
    approvalRequestId: null,
    approvalGrantId: null,
    outcome: null,
    safeErrorCode: null,
  });

  const { parameters, preview } = stateCheck.value;
  const parameterHash = computeBindingHash({ action, environment, targetId, parameters });

  const approvalRequestId = deps.ids.uuid();
  const createdAt = deps.clock.now();
  const expiresAt = createdAt + deps.securityPolicy.approvalRequestExpiryMs;

  deps.db
    .insert(approvalRequests)
    .values({
      id: approvalRequestId,
      correlationId,
      action,
      environment,
      targetId,
      requestedByUserId: actor.userId,
      riskCategory: rule.riskCategory,
      requiredScope: rule.requiredScope,
      parameters,
      parameterHash,
      impactPreview: preview,
      status: "pending",
      expiresAt,
      createdAt,
    })
    .run();

  auditLog.record({
    ...base,
    eventType: "approval_request_created",
    riskCategory: rule.riskCategory,
    targetResourceIds: [targetId],
    parameterHash,
    policyDecision: "allow",
    approvalRequestId,
    approvalGrantId: null,
    outcome: "success",
    safeErrorCode: null,
  });

  const response = PrepareResponseSchema.parse({
    correlationId,
    approvalRequestId,
    status: "pending",
    expiresAt,
    impactPreview: preview,
  });

  res.status(201).json(redact(response));
}

// ---------------------------------------------------------------------------
// Execute pipeline (Phase 7)
// ---------------------------------------------------------------------------

interface ExecuteResolution {
  readonly environment: Environment;
  readonly targetId: string;
  /** Must reproduce exactly what the corresponding prepare route used, or a legitimately-approved grant's hash will never match. */
  readonly parameters: Record<string, unknown>;
}

interface ExecuteInputBase {
  readonly approvalGrantId: string;
  readonly idempotencyKey: string;
}

interface ExecuteFlowConfig<TInput extends ExecuteInputBase> {
  readonly deps: AppDeps;
  readonly auditLog: AuditLogger;
  readonly req: Request;
  readonly res: Response;
  readonly action: WriteAction;
  readonly inputSchema: { safeParse: (value: unknown) => { success: true; data: TInput } | { success: false } };
  resolveTarget(input: TInput): PrepareOutcome<ExecuteResolution>;
  /** Re-validate the resource is still in an executable state -- it may have changed since approval. */
  checkState(input: TInput, resolution: ExecuteResolution): PrepareOutcome<void>;
  /** Called only after every check passed and the grant was atomically consumed. */
  performWrite(input: TInput, resolution: ExecuteResolution, actorUserId: string): Record<string, unknown>;
}

/**
 * Shared shape for all three execute_* routes. Order follows the brief's own
 * listing of what "the server must reject": missing/expired/replayed/wrong-
 * user grants, then changed parameters/target, then invalid state, then
 * insufficient privileges -- except idempotency is checked FIRST, before any
 * grant validation at all. That ordering is deliberate, not incidental: a
 * safe retry after a successful execution presents an already-consumed
 * grant, so checking idempotency after grant validation would make
 * "return-cached" mode impossible to reach -- every retry would die on
 * GRANT_ALREADY_CONSUMED before the idempotency check ever ran.
 */
function runExecuteFlow<TInput extends ExecuteInputBase>(config: ExecuteFlowConfig<TInput>): void {
  const { deps, auditLog, req, res, action } = config;
  const requestSource = parseRequestSource(req);
  const actor: Actor | undefined = req.actor;

  if (!actor) {
    sendError(res, 500, "INTERNAL_ERROR");
    return;
  }

  const parsedInput = config.inputSchema.safeParse(req.body);
  if (!parsedInput.success) {
    const correlationId = deps.ids.correlationId();
    auditLog.record({
      correlationId,
      actorId: actor.userId,
      requestSource,
      action,
      eventType: "validation_result",
      riskCategory: null,
      targetResourceIds: [],
      parameterHash: null,
      policyDecision: null,
      approvalRequestId: null,
      approvalGrantId: null,
      outcome: "failure",
      safeErrorCode: "VALIDATION_ERROR",
    });
    sendError(res, 400, "VALIDATION_ERROR", correlationId);
    return;
  }

  const resolution = config.resolveTarget(parsedInput.data);
  if (!resolution.ok) {
    const correlationId = deps.ids.correlationId();
    auditLog.record({
      correlationId,
      actorId: actor.userId,
      requestSource,
      action,
      eventType: "validation_result",
      riskCategory: null,
      targetResourceIds: [],
      parameterHash: null,
      policyDecision: null,
      approvalRequestId: null,
      approvalGrantId: null,
      outcome: "failure",
      safeErrorCode: resolution.code,
    });
    sendError(res, resolution.status, resolution.code, correlationId);
    return;
  }

  const { environment, targetId, parameters } = resolution.value;

  // --- Idempotency short-circuit -- see the function-level doc comment. ---
  const existingRecord = deps.db
    .select()
    .from(idempotencyRecords)
    .where(
      and(
        eq(idempotencyRecords.userId, actor.userId),
        eq(idempotencyRecords.action, action),
        eq(idempotencyRecords.targetId, targetId),
        eq(idempotencyRecords.idempotencyKey, parsedInput.data.idempotencyKey),
      ),
    )
    .get();

  if (existingRecord) {
    if (deps.securityPolicy.idempotencyReplayPolicy === "return-cached") {
      auditLog.record({
        correlationId: existingRecord.correlationId,
        actorId: actor.userId,
        requestSource,
        action,
        eventType: "write_succeeded",
        riskCategory: null,
        targetResourceIds: [targetId],
        parameterHash: null,
        policyDecision: "allow",
        approvalRequestId: null,
        approvalGrantId: null,
        outcome: "success",
        safeErrorCode: null,
      });
      res.status(200).json(redact(ExecuteResponseSchema.parse(existingRecord.result)));
      return;
    }

    auditLog.record({
      correlationId: existingRecord.correlationId,
      actorId: actor.userId,
      requestSource,
      action,
      eventType: "write_failed",
      riskCategory: null,
      targetResourceIds: [targetId],
      parameterHash: null,
      policyDecision: "deny",
      approvalRequestId: null,
      approvalGrantId: null,
      outcome: "failure",
      safeErrorCode: "IDEMPOTENCY_KEY_REPLAY_REJECTED",
    });
    sendError(res, 409, "IDEMPOTENCY_KEY_REPLAY_REJECTED", existingRecord.correlationId);
    return;
  }

  // --- Grant validation ---
  const grant = deps.db.select().from(approvalGrants).where(eq(approvalGrants.id, parsedInput.data.approvalGrantId)).get();
  if (!grant) {
    const correlationId = deps.ids.correlationId();
    auditLog.record({
      correlationId,
      actorId: actor.userId,
      requestSource,
      action,
      eventType: "policy_decision",
      riskCategory: null,
      targetResourceIds: [targetId],
      parameterHash: null,
      policyDecision: "deny",
      approvalRequestId: null,
      approvalGrantId: null,
      outcome: "failure",
      safeErrorCode: "GRANT_INVALID",
    });
    sendError(res, 404, "GRANT_INVALID", correlationId);
    return;
  }

  const base = { correlationId: grant.correlationId, actorId: actor.userId, requestSource, action };

  auditLog.record({
    ...base,
    eventType: "action_requested",
    riskCategory: grant.riskCategory,
    targetResourceIds: [targetId],
    parameterHash: null,
    policyDecision: null,
    approvalRequestId: grant.approvalRequestId,
    approvalGrantId: grant.id,
    outcome: null,
    safeErrorCode: null,
  });

  if (grant.consumedAt !== null) {
    auditLog.record({
      ...base,
      eventType: "policy_decision",
      riskCategory: grant.riskCategory,
      targetResourceIds: [targetId],
      parameterHash: null,
      policyDecision: "deny",
      approvalRequestId: grant.approvalRequestId,
      approvalGrantId: grant.id,
      outcome: "failure",
      safeErrorCode: "GRANT_ALREADY_CONSUMED",
    });
    sendError(res, 409, "GRANT_ALREADY_CONSUMED", base.correlationId);
    return;
  }

  if (grant.expiresAt <= deps.clock.now()) {
    auditLog.record({
      ...base,
      eventType: "policy_decision",
      riskCategory: grant.riskCategory,
      targetResourceIds: [targetId],
      parameterHash: null,
      policyDecision: "deny",
      approvalRequestId: grant.approvalRequestId,
      approvalGrantId: grant.id,
      outcome: "failure",
      safeErrorCode: "GRANT_EXPIRED",
    });
    sendError(res, 409, "GRANT_EXPIRED", base.correlationId);
    return;
  }

  if (grant.approvedByUserId !== actor.userId) {
    auditLog.record({
      ...base,
      eventType: "authorization_decision",
      riskCategory: grant.riskCategory,
      targetResourceIds: [targetId],
      parameterHash: null,
      policyDecision: "deny",
      approvalRequestId: grant.approvalRequestId,
      approvalGrantId: grant.id,
      outcome: "failure",
      safeErrorCode: "GRANT_USER_MISMATCH",
    });
    sendError(res, 403, "GRANT_USER_MISMATCH", base.correlationId);
    return;
  }

  const recomputedHash = computeBindingHash({ action, environment, targetId, parameters });
  if (recomputedHash !== grant.parameterHash) {
    auditLog.record({
      ...base,
      eventType: "policy_decision",
      riskCategory: grant.riskCategory,
      targetResourceIds: [targetId],
      parameterHash: recomputedHash,
      policyDecision: "deny",
      approvalRequestId: grant.approvalRequestId,
      approvalGrantId: grant.id,
      outcome: "failure",
      safeErrorCode: "GRANT_BINDING_MISMATCH",
    });
    sendError(res, 409, "GRANT_BINDING_MISMATCH", base.correlationId);
    return;
  }

  auditLog.record({
    ...base,
    eventType: "policy_decision",
    riskCategory: grant.riskCategory,
    targetResourceIds: [targetId],
    parameterHash: recomputedHash,
    policyDecision: "allow",
    approvalRequestId: grant.approvalRequestId,
    approvalGrantId: grant.id,
    outcome: null,
    safeErrorCode: null,
  });

  // --- Scope re-check: authorization is re-validated at execute, never inherited from the grant. ---
  const approvalRequest = deps.db.select().from(approvalRequests).where(eq(approvalRequests.id, grant.approvalRequestId)).get();
  if (!approvalRequest) {
    sendError(res, 500, "INTERNAL_ERROR", base.correlationId);
    return;
  }

  const scopeDecision = authorizeScope(actor.scopes, approvalRequest.requiredScope);
  auditLog.record({
    ...base,
    eventType: "authorization_decision",
    riskCategory: grant.riskCategory,
    targetResourceIds: [targetId],
    parameterHash: recomputedHash,
    policyDecision: scopeDecision.allowed ? "allow" : "deny",
    approvalRequestId: grant.approvalRequestId,
    approvalGrantId: grant.id,
    outcome: scopeDecision.allowed ? null : "failure",
    safeErrorCode: scopeDecision.allowed ? null : scopeDecision.reasonCode,
  });
  if (!scopeDecision.allowed) {
    sendError(res, 403, scopeDecision.reasonCode, base.correlationId);
    return;
  }

  // --- State re-check: may have changed since approval (e.g. another execution for the same target landed first). ---
  const stateCheck = config.checkState(parsedInput.data, resolution.value);
  if (!stateCheck.ok) {
    auditLog.record({
      ...base,
      eventType: "policy_decision",
      riskCategory: grant.riskCategory,
      targetResourceIds: [targetId],
      parameterHash: recomputedHash,
      policyDecision: "deny",
      approvalRequestId: grant.approvalRequestId,
      approvalGrantId: grant.id,
      outcome: "failure",
      safeErrorCode: stateCheck.code,
    });
    sendError(res, stateCheck.status, stateCheck.code, base.correlationId);
    return;
  }

  auditLog.record({
    ...base,
    eventType: "policy_decision",
    riskCategory: grant.riskCategory,
    targetResourceIds: [targetId],
    parameterHash: recomputedHash,
    policyDecision: "allow",
    approvalRequestId: grant.approvalRequestId,
    approvalGrantId: grant.id,
    outcome: null,
    safeErrorCode: null,
  });

  // --- Atomic consume. No `await` anywhere in this function -- better-sqlite3
  // is synchronous, so this conditional UPDATE is what actually guarantees
  // single-use, not merely the absence of an await between the checks above
  // and this write. See docs/implementation-plan.md §5. ---
  const consumedAt = deps.clock.now();
  const consumption = deps.db
    .update(approvalGrants)
    .set({ consumedAt })
    .where(and(eq(approvalGrants.id, grant.id), isNull(approvalGrants.consumedAt)))
    .run();
  if (consumption.changes !== 1) {
    auditLog.record({
      ...base,
      eventType: "policy_decision",
      riskCategory: grant.riskCategory,
      targetResourceIds: [targetId],
      parameterHash: recomputedHash,
      policyDecision: "deny",
      approvalRequestId: grant.approvalRequestId,
      approvalGrantId: grant.id,
      outcome: "failure",
      safeErrorCode: "GRANT_ALREADY_CONSUMED",
    });
    sendError(res, 409, "GRANT_ALREADY_CONSUMED", base.correlationId);
    return;
  }

  // Distinct from write_attempted below: this marks the Approval Grant's own
  // lifecycle transition (consumed), not the domain write it authorized --
  // matching the brief's "approval granted, denied, expired, or consumed" as
  // a named audit category in its own right.
  auditLog.record({
    ...base,
    eventType: "approval_consumed",
    riskCategory: grant.riskCategory,
    targetResourceIds: [targetId],
    parameterHash: recomputedHash,
    policyDecision: "allow",
    approvalRequestId: grant.approvalRequestId,
    approvalGrantId: grant.id,
    outcome: "success",
    safeErrorCode: null,
  });

  auditLog.record({
    ...base,
    eventType: "write_attempted",
    riskCategory: grant.riskCategory,
    targetResourceIds: [targetId],
    parameterHash: recomputedHash,
    policyDecision: "allow",
    approvalRequestId: grant.approvalRequestId,
    approvalGrantId: grant.id,
    outcome: null,
    safeErrorCode: null,
  });

  const result = config.performWrite(parsedInput.data, resolution.value, actor.userId);
  const response = ExecuteResponseSchema.parse({ correlationId: base.correlationId, result });

  deps.db
    .insert(idempotencyRecords)
    .values({
      id: deps.ids.uuid(),
      idempotencyKey: parsedInput.data.idempotencyKey,
      userId: actor.userId,
      action,
      targetId,
      correlationId: base.correlationId,
      result: response,
      createdAt: deps.clock.now(),
    })
    .run();

  auditLog.record({
    ...base,
    eventType: "write_succeeded",
    riskCategory: grant.riskCategory,
    targetResourceIds: [targetId],
    parameterHash: recomputedHash,
    policyDecision: "allow",
    approvalRequestId: grant.approvalRequestId,
    approvalGrantId: grant.id,
    outcome: "success",
    safeErrorCode: null,
  });

  res.status(200).json(redact(response));
}

export function createWriteToolsRouter(deps: AppDeps, auditLog: AuditLogger): Router {
  const router = Router();
  const sessionMiddleware = requireSession(deps.db, deps.clock);

  router.post("/deployment-retry/prepare", sessionMiddleware, (req, res) => {
    runPrepareFlow({
      deps,
      auditLog,
      req,
      res,
      action: "deployment_retry",
      inputSchema: PrepareDeploymentRetryInputSchema,
      resolveTarget: (input) => {
        const deployment = deps.db.select().from(deployments).where(eq(deployments.id, input.deploymentId)).get();
        if (!deployment) {
          return { ok: false, status: 404, code: "NOT_FOUND" };
        }
        return { ok: true, value: { environment: deployment.environment, targetId: deployment.id } };
      },
      checkStateAndBuildPreview: (input) => {
        const eligibility = resolveRetryEligibility(deps, input.deploymentId);
        if (!eligibility.ok) {
          return eligibility;
        }

        const { deployment, release } = eligibility.value;
        const preview = DeploymentRetryImpactPreviewSchema.parse({
          environment: deployment.environment,
          release,
          previousAttempt: { deploymentId: deployment.id, failedAt: deployment.createdAt },
        });

        return { ok: true, value: { parameters: { deploymentId: deployment.id }, preview } };
      },
    });
  });

  router.post("/release-rollback/prepare", sessionMiddleware, (req, res) => {
    runPrepareFlow({
      deps,
      auditLog,
      req,
      res,
      action: "release_rollback",
      inputSchema: PrepareReleaseRollbackInputSchema,
      // Deliberately does NOT check that releaseId exists here: environment
      // (unlike deployment-retry, where it must be derived by looking up the
      // resource) is already known directly from the input, so authorization
      // can run before resource existence is revealed. Existence is checked
      // in checkStateAndBuildPreview instead, which only runs after the scope
      // check passes -- an unauthorized caller learns "denied," never
      // "not found," which resource-existence a legitimate caller could
      // learn anyway (release:read is universal in this demo).
      resolveTarget: (input) => ({ ok: true, value: { environment: input.environment, targetId: input.releaseId } }),
      checkStateAndBuildPreview: (input) => {
        const eligibility = resolveRollbackEligibility(deps, input.releaseId, input.environment);
        if (!eligibility.ok) {
          return eligibility;
        }

        const preview = ReleaseRollbackImpactPreviewSchema.parse({
          environment: input.environment,
          currentActiveRelease: eligibility.value.currentActiveRelease,
          targetRelease: eligibility.value.targetRelease,
          targetReleaseLastSucceededAt: eligibility.value.targetReleaseLastSucceededAt,
        });

        return {
          ok: true,
          value: { parameters: { releaseId: eligibility.value.targetRelease.id, environment: input.environment }, preview },
        };
      },
    });
  });

  router.post("/incident-creation/prepare", sessionMiddleware, (req, res) => {
    runPrepareFlow({
      deps,
      auditLog,
      req,
      res,
      action: "incident_creation",
      inputSchema: PrepareIncidentCreationInputSchema,
      resolveTarget: (input) => ({ ok: true, value: { environment: input.environment, targetId: input.environment } }),
      checkStateAndBuildPreview: (input) => {
        let linkedDeployment: { id: string; releaseVersion: string } | null = null;

        if (input.deploymentId) {
          const deployment = deps.db.select().from(deployments).where(eq(deployments.id, input.deploymentId)).get();
          if (!deployment) {
            return { ok: false, status: 404, code: "NOT_FOUND" };
          }
          if (deployment.environment !== input.environment) {
            return { ok: false, status: 400, code: "VALIDATION_ERROR" };
          }

          const release = deps.db.select().from(releases).where(eq(releases.id, deployment.releaseId)).get();
          if (!release) {
            return { ok: false, status: 500, code: "INTERNAL_ERROR" };
          }

          linkedDeployment = { id: deployment.id, releaseVersion: release.version };
        }

        const preview = IncidentCreationImpactPreviewSchema.parse({
          environment: input.environment,
          title: input.title,
          severity: input.severity,
          linkedDeployment,
        });

        return {
          ok: true,
          value: {
            parameters: { environment: input.environment, title: input.title, severity: input.severity, deploymentId: input.deploymentId ?? null },
            preview,
          },
        };
      },
    });
  });

  router.post("/deployment-retry/execute", sessionMiddleware, (req, res) => {
    runExecuteFlow({
      deps,
      auditLog,
      req,
      res,
      action: "deployment_retry",
      inputSchema: ExecuteDeploymentRetryInputSchema,
      resolveTarget: (input) => {
        const deployment = deps.db.select().from(deployments).where(eq(deployments.id, input.deploymentId)).get();
        if (!deployment) {
          return { ok: false, status: 404, code: "NOT_FOUND" };
        }
        return {
          ok: true,
          value: { environment: deployment.environment, targetId: deployment.id, parameters: { deploymentId: deployment.id } },
        };
      },
      checkState: (input) => {
        const eligibility = resolveRetryEligibility(deps, input.deploymentId);
        return eligibility.ok ? { ok: true, value: undefined } : eligibility;
      },
      performWrite: (input, resolution, actorUserId) => {
        const deployment = deps.db.select().from(deployments).where(eq(deployments.id, input.deploymentId)).get();
        if (!deployment) {
          throw new Error("deployment vanished after passing checkState -- unreachable in this app, which never deletes rows");
        }
        const release = deps.db.select().from(releases).where(eq(releases.id, deployment.releaseId)).get();
        if (!release) {
          throw new Error("release vanished after passing checkState -- unreachable, FK guarantees referential integrity");
        }

        const newDeploymentId = deps.ids.uuid();
        deps.db
          .insert(deployments)
          .values({
            id: newDeploymentId,
            releaseId: deployment.releaseId,
            environment: deployment.environment,
            // Simulated execution is deterministic, never a coin flip -- see
            // docs/implementation-plan.md §2.10.
            status: "succeeded",
            triggeredByUserId: actorUserId,
            createdAt: deps.clock.now(),
          })
          .run();

        return { deploymentId: newDeploymentId, environment: deployment.environment, releaseVersion: release.version, status: "succeeded" };
      },
    });
  });

  router.post("/release-rollback/execute", sessionMiddleware, (req, res) => {
    runExecuteFlow({
      deps,
      auditLog,
      req,
      res,
      action: "release_rollback",
      inputSchema: ExecuteReleaseRollbackInputSchema,
      // Pure, DB-free, and mirrors prepare's ordering: authorization runs
      // before resource existence is revealed (see the note on the prepare
      // route above). Parameters built here from raw input are guaranteed to
      // equal what prepare hashed, since releaseId is a primary key -- if it
      // resolves to a real row at all, that row's id is exactly this string.
      resolveTarget: (input) => ({
        ok: true,
        value: { environment: input.environment, targetId: input.releaseId, parameters: { releaseId: input.releaseId, environment: input.environment } },
      }),
      checkState: (input) => {
        const eligibility = resolveRollbackEligibility(deps, input.releaseId, input.environment);
        return eligibility.ok ? { ok: true, value: undefined } : eligibility;
      },
      performWrite: (input, resolution, actorUserId) => {
        const targetRelease = deps.db.select().from(releases).where(eq(releases.id, input.releaseId)).get();
        if (!targetRelease) {
          throw new Error("release vanished after passing checkState -- unreachable in this app, which never deletes rows");
        }

        const newDeploymentId = deps.ids.uuid();
        deps.db
          .insert(deployments)
          .values({
            id: newDeploymentId,
            releaseId: targetRelease.id,
            environment: input.environment,
            status: "succeeded",
            triggeredByUserId: actorUserId,
            createdAt: deps.clock.now(),
          })
          .run();

        return { deploymentId: newDeploymentId, environment: input.environment, releaseVersion: targetRelease.version, status: "succeeded" };
      },
    });
  });

  router.post("/incident-creation/execute", sessionMiddleware, (req, res) => {
    runExecuteFlow({
      deps,
      auditLog,
      req,
      res,
      action: "incident_creation",
      inputSchema: ExecuteIncidentCreationInputSchema,
      resolveTarget: (input) => ({
        ok: true,
        value: {
          environment: input.environment,
          targetId: input.environment,
          parameters: { environment: input.environment, title: input.title, severity: input.severity, deploymentId: input.deploymentId ?? null },
        },
      }),
      checkState: (input) => {
        if (!input.deploymentId) {
          return { ok: true, value: undefined };
        }
        const deployment = deps.db.select().from(deployments).where(eq(deployments.id, input.deploymentId)).get();
        if (!deployment) {
          return { ok: false, status: 404, code: "NOT_FOUND" };
        }
        if (deployment.environment !== input.environment) {
          return { ok: false, status: 400, code: "VALIDATION_ERROR" };
        }
        return { ok: true, value: undefined };
      },
      performWrite: (input, resolution, actorUserId) => {
        const newIncidentId = deps.ids.uuid();
        deps.db
          .insert(incidents)
          .values({
            id: newIncidentId,
            environment: input.environment,
            deploymentId: input.deploymentId ?? null,
            title: input.title,
            severity: input.severity,
            status: "open",
            createdByUserId: actorUserId,
            createdAt: deps.clock.now(),
          })
          .run();

        return { incidentId: newIncidentId, environment: input.environment, title: input.title, severity: input.severity, status: "open" };
      },
    });
  });

  return router;
}
