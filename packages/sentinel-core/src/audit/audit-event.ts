import { z } from "zod";
import { RiskCategorySchema } from "../domain/risk.js";
import { SafeErrorCodeSchema } from "../policy/safe-error-code.js";

export const REQUEST_SOURCES = ["ui", "webmcp", "api"] as const;

/**
 * Client-asserted, descriptive metadata -- both the Agent Console and the
 * normal UI issue same-origin fetch calls from the same page, so nothing on
 * the wire actually distinguishes them. Recorded for audit because it's
 * useful when the client is honest; never read by policy. See
 * docs/implementation-plan.md §4 ("An honesty note on source").
 */
export const RequestSourceSchema = z.enum(REQUEST_SOURCES);

export type RequestSource = z.infer<typeof RequestSourceSchema>;

export const AUDIT_EVENT_TYPES = [
  "action_requested",
  "validation_result",
  "authorization_decision",
  "policy_decision",
  "approval_request_created",
  "approval_granted",
  "approval_denied",
  "approval_expired",
  "approval_consumed",
  "write_attempted",
  "write_succeeded",
  "write_failed",
  // Reads have no approval lifecycle -- one terminal event per call covers
  // "requested and its result" (the brief's audit requirement for reads),
  // where a write needs the finer-grained steps above. Added in Phase 4,
  // once a real read pipeline existed to reveal that gap in this enum.
  "read_succeeded",
  "read_failed",
] as const;

export const AuditEventTypeSchema = z.enum(AUDIT_EVENT_TYPES);

export type AuditEventType = z.infer<typeof AuditEventTypeSchema>;

export const AuditEventSchema = z.object({
  id: z.string().min(1),
  correlationId: z.string().min(1),
  eventType: AuditEventTypeSchema,
  occurredAt: z.number().int().nonnegative(),
  /** Null for pre-authentication events (e.g. a rejected login, a failed CSRF check) -- there is no actor to attribute them to. */
  actorId: z.string().min(1).nullable(),
  requestSource: RequestSourceSchema,
  /**
   * A WriteAction for write-intent steps, or a free-form read-tool/UI action
   * identifier for read steps -- audit covers both, but only writes have a
   * closed Action vocabulary (see domain/action.ts).
   */
  action: z.string().min(1),
  riskCategory: RiskCategorySchema.nullable(),
  targetResourceIds: z.array(z.string().min(1)),
  /** SHA-256 canonical parameter-binding hash, present only once an action's parameters are known. */
  parameterHash: z.string().min(1).nullable(),
  policyDecision: z.enum(["allow", "deny"]).nullable(),
  approvalRequestId: z.string().min(1).nullable(),
  approvalGrantId: z.string().min(1).nullable(),
  outcome: z.enum(["success", "failure"]).nullable(),
  safeErrorCode: SafeErrorCodeSchema.nullable(),
});

export type AuditEvent = z.infer<typeof AuditEventSchema>;
