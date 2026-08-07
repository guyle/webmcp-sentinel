import { Router } from "express";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { sessions, users } from "../db/schema.js";
import { verifyPassword } from "../auth/password.js";
import { sendError } from "../http/errors.js";
import {
  clearSessionCookie,
  getSessionCookie,
  requireSession,
  SESSION_DURATION_MS,
  setSessionCookie,
} from "../http/session.js";

const LoginRequestSchema = z
  .object({
    email: z.string().email(),
    password: z.string().min(1),
  })
  .strict();

export function createAuthRouter(deps: AppDeps): Router {
  const router = Router();
  const sessionMiddleware = requireSession(deps.db, deps.clock);

  router.post("/login", (req, res) => {
    const parsed = LoginRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, "VALIDATION_ERROR");
      return;
    }

    const user = deps.db.select().from(users).where(eq(users.email, parsed.data.email)).get();

    // Deliberately identical response for "no such user" and "wrong
    // password" -- distinguishing them would let a client enumerate
    // registered emails.
    if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
      sendError(res, 401, "UNAUTHENTICATED");
      return;
    }

    const sessionId = deps.ids.sessionId();
    const createdAt = deps.clock.now();
    const expiresAt = createdAt + SESSION_DURATION_MS;

    deps.db.insert(sessions).values({ id: sessionId, userId: user.id, createdAt, expiresAt }).run();
    setSessionCookie(res, sessionId, expiresAt, deps.clock, deps.cookieSecure);

    res.status(200).json({ user: { id: user.id, email: user.email, name: user.name, scopes: user.scopes } });
  });

  router.post("/logout", sessionMiddleware, (req, res) => {
    const sessionId = getSessionCookie(req);
    if (sessionId) {
      deps.db.delete(sessions).where(eq(sessions.id, sessionId)).run();
    }

    clearSessionCookie(res, deps.cookieSecure);
    res.status(204).end();
  });

  router.get("/me", sessionMiddleware, (req, res) => {
    res.status(200).json({ user: req.actor });
  });

  return router;
}
