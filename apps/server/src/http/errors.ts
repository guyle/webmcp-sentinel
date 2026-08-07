import type { Response } from "express";
import { SAFE_ERROR_MESSAGES, type SafeErrorCode } from "sentinel-core";

/** The only way a route handler should produce an error response -- never a raw exception message. */
export function sendError(res: Response, status: number, code: SafeErrorCode): void {
  res.status(status).json({ error: { code, message: SAFE_ERROR_MESSAGES[code] } });
}
