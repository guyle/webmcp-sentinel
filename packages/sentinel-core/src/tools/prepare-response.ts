import { z } from "zod";

/**
 * The response shape every prepare_* tool returns, per the brief: "Return
 * the approval request ID, status, expiry, and sanitized impact preview."
 * impactPreview is validated against its own tool-specific schema first
 * (e.g. DeploymentRetryImpactPreviewSchema) before being wrapped here.
 */
export const PrepareResponseSchema = z.object({
  correlationId: z.string().min(1),
  approvalRequestId: z.string().min(1),
  status: z.literal("pending"),
  expiresAt: z.number().int().nonnegative(),
  impactPreview: z.record(z.string(), z.unknown()),
});

export type PrepareResponse = z.infer<typeof PrepareResponseSchema>;
