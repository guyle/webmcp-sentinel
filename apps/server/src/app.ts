import express, { type Express, type NextFunction, type Request, type Response } from "express";
import cookieParser from "cookie-parser";
import type { Clock, IdGenerator, SecurityPolicyConfig } from "sentinel-core";
import type { Db } from "./db/client.js";
import { createAuditLogger } from "./audit/audit-log.js";
import { requireTrustedOrigin } from "./http/csrf.js";
import { sendError } from "./http/errors.js";
import { createApprovalsRouter } from "./routes/approvals.js";
import { createAuthRouter } from "./routes/auth.js";
import { createToolsRouter } from "./routes/tools.js";
import { createUiSupportRouter } from "./routes/ui-support.js";
import { createWriteToolsRouter } from "./routes/write-tools.js";

export interface AppDeps {
  readonly db: Db;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** The single origin this app serves its own frontend from -- writes from any other origin are rejected. */
  readonly trustedOrigin: string;
  /** Whether to set the Secure cookie flag. False for local HTTP development, true behind real HTTPS. */
  readonly cookieSecure: boolean;
  readonly securityPolicy: SecurityPolicyConfig;
}

/** A factory, not a singleton -- see docs/implementation-plan.md §2.1. Never called at import time. */
export function createApp(deps: AppDeps): Express {
  const app = express();
  // Derived from deps, not a separate injected dependency -- nothing ever
  // needs a fake AuditLogger, only a real one plus the fake Clock/IdGenerator
  // it's built from. Tests read audit_events back via the harness instead.
  const auditLog = createAuditLogger(deps.db, deps.clock, deps.ids);

  app.use((_req, res, next) => {
    // Origin isolation is already the default (Chrome M106+), but sent
    // explicitly anyway -- see docs/adr/0001-architecture.md.
    res.setHeader("Origin-Agent-Cluster", "?1");
    next();
  });

  app.use(express.json());
  app.use(cookieParser());
  app.use(requireTrustedOrigin(deps.trustedOrigin));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use("/api/auth", createAuthRouter(deps));
  app.use("/api/tools", createToolsRouter(deps, auditLog));
  app.use("/api/tools", createWriteToolsRouter(deps, auditLog));
  app.use("/api/approval-requests", createApprovalsRouter(deps, auditLog));
  app.use("/api", createUiSupportRouter(deps));

  app.use((_req, res) => {
    sendError(res, 404, "NOT_FOUND");
  });

  // 4-arg signature is what makes Express treat this as an error handler.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- required by Express's error-handler signature
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SyntaxError && "body" in err) {
      sendError(res, 400, "VALIDATION_ERROR");
      return;
    }
    console.error(err);
    sendError(res, 500, "INTERNAL_ERROR");
  });

  return app;
}
