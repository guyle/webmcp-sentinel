import { z } from "zod";
import { EnvironmentSchema } from "../domain/environment.js";

/** Enforced by the query's LIMIT clause, not by this schema -- see apps/server/src/routes/tools.ts. */
export const INCIDENT_SUMMARY_MAX_RESULTS = 50;

export const IncidentSummaryInputSchema = z
  .object({
    environment: EnvironmentSchema.optional(),
    status: z.enum(["open", "resolved"]).optional(),
  })
  .strict();

export type IncidentSummaryInput = z.infer<typeof IncidentSummaryInputSchema>;

export const IncidentCommentSchema = z.object({
  author: z.string().min(1),
  body: z.string().min(1),
  createdAt: z.number().int().nonnegative(),
});

export const IncidentSummaryEntrySchema = z.object({
  id: z.string().min(1),
  environment: EnvironmentSchema,
  title: z.string().min(1),
  severity: z.enum(["low", "medium", "high", "critical"]),
  status: z.enum(["open", "resolved"]),
  createdAt: z.number().int().nonnegative(),
  comments: z.array(IncidentCommentSchema),
});

export const IncidentSummaryOutputSchema = z.object({
  incidents: z.array(IncidentSummaryEntrySchema),
  /**
   * Always true, unconditionally. Comments are always potentially
   * user-generated or externally sourced, so this tool's output is always
   * flagged as potentially untrusted rather than trying to dynamically
   * detect whether one particular response happens to contain anything
   * adversarial -- see CONTEXT.md "Comment".
   */
  containsUntrustedContent: z.literal(true),
});

export type IncidentSummaryOutput = z.infer<typeof IncidentSummaryOutputSchema>;
