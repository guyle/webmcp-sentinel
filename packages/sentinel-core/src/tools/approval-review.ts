import { z } from "zod";
import { EnvironmentSchema } from "../domain/environment.js";
import { RiskCategorySchema } from "../domain/risk.js";
import { ScopeSchema } from "../domain/scope.js";
import { WriteActionSchema } from "../domain/action.js";

/**
 * `reason` is optional at the schema level -- whether it's actually required
 * depends on the target ApprovalRequest's riskCategory (write_high), which
 * isn't knowable until the request is loaded server-side, so that's enforced
 * in the route handler, not here.
 */
export const ApproveRequestBodySchema = z
  .object({
    reason: z.string().min(1).optional(),
  })
  .strict();

export type ApproveRequestBody = z.infer<typeof ApproveRequestBodySchema>;

/** No fields at all -- the brief only ever discusses a reason requirement for approving, never for denying. */
export const DenyRequestBodySchema = z.object({}).strict();

export const ApproveResponseSchema = z.object({
  correlationId: z.string().min(1),
  approvalGrantId: z.string().min(1),
  status: z.literal("approved"),
  expiresAt: z.number().int().nonnegative(),
});

export type ApproveResponse = z.infer<typeof ApproveResponseSchema>;

export const DenyResponseSchema = z.object({
  correlationId: z.string().min(1),
  status: z.literal("denied"),
});

export type DenyResponse = z.infer<typeof DenyResponseSchema>;

export const APPROVAL_REQUEST_STATUSES = ["pending", "approved", "denied", "expired"] as const;

export const ApprovalRequestStatusSchema = z.enum(APPROVAL_REQUEST_STATUSES);

export type ApprovalRequestStatus = z.infer<typeof ApprovalRequestStatusSchema>;

/**
 * The sanitized shape returned by GET /api/approval-requests/:id for the
 * review screen.
 *
 * Two fields were originally excluded here and have since been added back,
 * each for its own reason:
 *
 * - `parameters` (added in Phase 8): the normal UI's execute step must
 *   resubmit the exact same canonical parameters it originally prepared
 *   with, and there is no other channel to recover them once the user has
 *   navigated to the review screen. They aren't secrets (a deploymentId or
 *   releaseId, not a credential), so excluding them bought no real security
 *   and broke the ordinary UI flow across a page load.
 *
 * - `parameterHash`: originally omitted as pure security plumbing with no UI
 *   purpose. It has one now -- showing the reviewer what their approval is
 *   actually bound to is the clearest way to convey that approving is not a
 *   general permission but a commitment to one exact tuple. Publishing the
 *   digest discloses nothing: it is SHA-256 over {action, environment,
 *   targetId, parameters}, and this same response already carries every one
 *   of those inputs, so any client could compute it itself. It remains
 *   server-recomputed and compared at execute time regardless of what the
 *   client believes it to be.
 */
export const ApprovalRequestViewSchema = z.object({
  id: z.string().min(1),
  action: WriteActionSchema,
  environment: EnvironmentSchema,
  targetId: z.string().min(1),
  requestedByUserId: z.string().min(1),
  riskCategory: RiskCategorySchema,
  requiredScope: ScopeSchema,
  parameters: z.record(z.string(), z.unknown()),
  parameterHash: z.string().min(1),
  impactPreview: z.record(z.string(), z.unknown()),
  status: ApprovalRequestStatusSchema,
  expiresAt: z.number().int().nonnegative(),
  createdAt: z.number().int().nonnegative(),
});

export type ApprovalRequestView = z.infer<typeof ApprovalRequestViewSchema>;
