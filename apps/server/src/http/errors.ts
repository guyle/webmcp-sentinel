import type { Response } from "express";
import { SAFE_ERROR_MESSAGES, type SafeErrorCode } from "sentinel-core";

/**
 * The only way a route handler should produce an error response -- never a
 * raw exception message. `correlationId`, when the caller has one (any
 * failure after a tool call has begun), is echoed back so a client -- or a
 * test -- can look up the denial's audit trail from the error response
 * alone, the same way a success response's correlationId works. Omitted
 * (not `null`) when no correlationId exists yet, e.g. CSRF/session
 * rejections that happen before any tool pipeline starts.
 */
export function sendError(res: Response, status: number, code: SafeErrorCode, correlationId?: string): void {
  res.status(status).json({
    error: { code, message: SAFE_ERROR_MESSAGES[code] },
    ...(correlationId !== undefined ? { correlationId } : {}),
  });
}
