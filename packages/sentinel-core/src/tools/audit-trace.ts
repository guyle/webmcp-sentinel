import { z } from "zod";
import { AuditEventSchema } from "../audit/audit-event.js";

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
