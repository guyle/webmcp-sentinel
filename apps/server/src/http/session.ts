import type { NextFunction, Request, RequestHandler, Response } from "express";
import { eq } from "drizzle-orm";
import type { Clock, Scope } from "sentinel-core";
import type { Db } from "../db/client.js";
import { sessions, users } from "../db/schema.js";
import { sendError } from "./errors.js";

export const SESSION_COOKIE_NAME = "sentinel_session";
export const SESSION_DURATION_MS = 24 * 60 * 60 * 1000;

export interface Actor {
  readonly userId: string;
  readonly email: string;
  readonly name: string;
  readonly scopes: readonly Scope[];
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- the standard way to augment Express's Request type
  namespace Express {
    interface Request {
      actor?: Actor;
    }
  }
}

/** Narrows cookie-parser's `Record<string, any>` once, at the one place it's read. */
export function getSessionCookie(req: Request): string | undefined {
  const value: unknown = (req.cookies as Record<string, unknown> | undefined)?.[SESSION_COOKIE_NAME];
  return typeof value === "string" ? value : undefined;
}

export function setSessionCookie(res: Response, sessionId: string, expiresAt: number, clock: Clock, secure: boolean): void {
  res.cookie(SESSION_COOKIE_NAME, sessionId, {
    httpOnly: true,
    secure,
    sameSite: "strict",
    path: "/",
    maxAge: expiresAt - clock.now(),
  });
}

export function clearSessionCookie(res: Response, secure: boolean): void {
  res.clearCookie(SESSION_COOKIE_NAME, { httpOnly: true, secure, sameSite: "strict", path: "/" });
}

/**
 * Scopes are looked up fresh from the users table on every request, never
 * cached in the session row or trusted from the client -- see
 * docs/adr/0001-architecture.md "Never trust client-provided claims for:
 * ...Permissions/scopes."
 */
export function requireSession(db: Db, clock: Clock): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const sessionId = getSessionCookie(req);
    if (!sessionId) {
      sendError(res, 401, "UNAUTHENTICATED");
      return;
    }

    const session = db.select().from(sessions).where(eq(sessions.id, sessionId)).get();
    if (!session || session.expiresAt <= clock.now()) {
      sendError(res, 401, "UNAUTHENTICATED");
      return;
    }

    const user = db.select().from(users).where(eq(users.id, session.userId)).get();
    if (!user) {
      sendError(res, 401, "UNAUTHENTICATED");
      return;
    }

    req.actor = { userId: user.id, email: user.email, name: user.name, scopes: user.scopes };
    next();
  };
}
