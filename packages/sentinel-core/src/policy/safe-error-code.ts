import { z } from "zod";

/**
 * Fixed vocabulary for denial/failure reasons, safe to persist in audit events
 * and return to clients. Never construct an error response from a raw
 * exception message -- map it to one of these first.
 */
export const SAFE_ERROR_CODES = [
  "UNAUTHENTICATED",
  "CSRF_VALIDATION_FAILED",
  "VALIDATION_ERROR",
  "INSUFFICIENT_SCOPE",
  "ACTION_NOT_ALLOWED",
  "INVALID_STATE_TRANSITION",
  "NOT_FOUND",
  "APPROVAL_REQUEST_EXPIRED",
  "APPROVAL_REQUEST_NOT_PENDING",
  "APPROVAL_REASON_REQUIRED",
  "GRANT_INVALID",
  "GRANT_EXPIRED",
  "GRANT_ALREADY_CONSUMED",
  "GRANT_USER_MISMATCH",
  "GRANT_BINDING_MISMATCH",
  "IDEMPOTENCY_KEY_REPLAY_REJECTED",
  "INTERNAL_ERROR",
] as const;

export const SafeErrorCodeSchema = z.enum(SAFE_ERROR_CODES);

export type SafeErrorCode = z.infer<typeof SafeErrorCodeSchema>;

/**
 * Fixed, generic copy per code -- never derived from the exception that
 * triggered it. Shared between server error responses and any future UI
 * rendering, so the wording only needs to be decided once.
 */
export const SAFE_ERROR_MESSAGES: Readonly<Record<SafeErrorCode, string>> = {
  UNAUTHENTICATED: "You must be signed in to do that.",
  CSRF_VALIDATION_FAILED: "This request could not be verified as coming from this application.",
  VALIDATION_ERROR: "The request was malformed or included invalid fields.",
  INSUFFICIENT_SCOPE: "You do not have permission to perform this action.",
  ACTION_NOT_ALLOWED: "This action is not available for the given target.",
  INVALID_STATE_TRANSITION: "This action is not valid for the current state of the target.",
  NOT_FOUND: "The requested resource could not be found.",
  APPROVAL_REQUEST_EXPIRED: "This approval request has expired. Please try again.",
  APPROVAL_REQUEST_NOT_PENDING: "This approval request has already been acted on.",
  APPROVAL_REASON_REQUIRED: "A reason is required to approve this action.",
  GRANT_INVALID: "This approval could not be verified.",
  GRANT_EXPIRED: "This approval has expired. Please try again.",
  GRANT_ALREADY_CONSUMED: "This approval has already been used.",
  GRANT_USER_MISMATCH: "This approval does not belong to the current user.",
  GRANT_BINDING_MISMATCH: "The action being executed does not match what was approved.",
  IDEMPOTENCY_KEY_REPLAY_REJECTED: "This request has already been submitted.",
  INTERNAL_ERROR: "Something went wrong. Please try again.",
};
