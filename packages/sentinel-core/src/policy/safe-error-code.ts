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
