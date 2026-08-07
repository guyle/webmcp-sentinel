import { Router, type Request, type Response } from "express";
import { eq } from "drizzle-orm";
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
  type Environment,
  type RequestSource,
  type SafeErrorCode,
  type WriteAction,
} from "sentinel-core";
import type { AppDeps } from "../app.js";
import type { Actor } from "../http/session.js";
import type { AuditLogger } from "../audit/audit-log.js";
import { approvalRequests, deployments, releases } from "../db/schema.js";
import { sendError } from "../http/errors.js";
import { requireSession } from "../http/session.js";

function parseRequestSource(req: Request): RequestSource {
  const header = req.get("X-Request-Source");
  return RequestSourceSchema.safeParse(header).success ? (header as RequestSource) : "api";
}

interface PrepareResolution {
  readonly environment: Environment;
  readonly targetId: string;
}

type PrepareOutcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly status: number; readonly code: SafeErrorCode };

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
        const deployment = deps.db.select().from(deployments).where(eq(deployments.id, input.deploymentId)).get();
        if (!deployment) {
          return { ok: false, status: 404, code: "NOT_FOUND" };
        }
        if (deployment.status !== "failed") {
          return { ok: false, status: 409, code: "INVALID_STATE_TRANSITION" };
        }

        const release = deps.db.select().from(releases).where(eq(releases.id, deployment.releaseId)).get();
        if (!release) {
          return { ok: false, status: 500, code: "INTERNAL_ERROR" };
        }

        const preview = DeploymentRetryImpactPreviewSchema.parse({
          environment: deployment.environment,
          release: { id: release.id, version: release.version },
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
        const targetRelease = deps.db.select().from(releases).where(eq(releases.id, input.releaseId)).get();
        if (!targetRelease) {
          return { ok: false, status: 404, code: "NOT_FOUND" };
        }

        // Rollback eligibility (CONTEXT.md): a prior succeeded Deployment on
        // this Environment, and not the currently active Release there.
        const succeededDeploymentsForEnvironment = deps.db
          .select()
          .from(deployments)
          .where(eq(deployments.environment, input.environment))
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

        const preview = ReleaseRollbackImpactPreviewSchema.parse({
          environment: input.environment,
          currentActiveRelease: currentActiveRelease
            ? { id: currentActiveRelease.id, version: currentActiveRelease.version }
            : null,
          targetRelease: { id: targetRelease.id, version: targetRelease.version },
          targetReleaseLastSucceededAt: targetReleaseDeployment.createdAt,
        });

        return {
          ok: true,
          value: { parameters: { releaseId: targetRelease.id, environment: input.environment }, preview },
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

  return router;
}
