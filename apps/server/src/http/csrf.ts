import type { NextFunction, Request, RequestHandler, Response } from "express";
import { sendError } from "./errors.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Applied globally, before routing, so every write endpoint -- present and
 * future -- inherits this check automatically instead of relying on each
 * route remembering to add it. Verified (docs/verification-log.md):
 * Sec-Fetch-Site is a forbidden header name, unforgeable by script; Origin
 * is reliably present on same-origin non-GET/HEAD requests. Neither is
 * trusted alone.
 */
export function requireTrustedOrigin(trustedOrigin: string): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (SAFE_METHODS.has(req.method)) {
      next();
      return;
    }

    if (req.get("Sec-Fetch-Site") !== "same-origin") {
      sendError(res, 403, "CSRF_VALIDATION_FAILED");
      return;
    }

    if (req.get("Origin") !== trustedOrigin) {
      sendError(res, 403, "CSRF_VALIDATION_FAILED");
      return;
    }

    next();
  };
}
