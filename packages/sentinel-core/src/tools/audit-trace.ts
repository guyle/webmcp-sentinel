import { z } from "zod";
import { AuditEventSchema, RequestSourceSchema } from "../audit/audit-event.js";

/** Backs GET /api/audit -- the audit-trace-by-correlation-ID view the brief requires the demo app to provide. */
export const AuditTraceQuerySchema = z
  .object({
    correlationId: z.string().min(1),
  })
  .strict();

export const AuditTraceResponseSchema = z.object({
  correlationId: z.string().min(1),
  events: z.array(AuditEventSchema),
});

export type AuditTraceResponse = z.infer<typeof AuditTraceResponseSchema>;

/**
 * One row of the recent-traces index backing GET /api/audit/recent. Without
 * it the audit view is a dead end for anyone who arrives without a
 * correlation ID already in hand -- you cannot inspect the evidentiary trail
 * of an action you did not just perform yourself. Summary fields only; the
 * events themselves still require an explicit per-correlation-ID lookup.
 */
export const AuditTraceSummarySchema = z.object({
  correlationId: z.string().min(1),
  action: z.string().min(1),
  startedAt: z.number().int().nonnegative(),
  eventCount: z.number().int().positive(),
  /** Derived from the constituent events: any failure wins, then any success, else still in flight. */
  outcome: z.enum(["success", "failure", "pending"]),
  requestSource: RequestSourceSchema,
});

export type AuditTraceSummary = z.infer<typeof AuditTraceSummarySchema>;

export const AuditRecentResponseSchema = z.object({
  traces: z.array(AuditTraceSummarySchema),
});

export type AuditRecentResponse = z.infer<typeof AuditRecentResponseSchema>;
