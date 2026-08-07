import { z } from "zod";
import { EnvironmentSchema } from "../domain/environment.js";

/** Enforced by the query's LIMIT clause, not by this schema -- see apps/server/src/routes/tools.ts. */
export const FAILED_DEPLOYMENTS_MAX_RESULTS = 50;

export const FailedDeploymentsInputSchema = z
  .object({
    environment: EnvironmentSchema.optional(),
  })
  .strict();

export type FailedDeploymentsInput = z.infer<typeof FailedDeploymentsInputSchema>;

export const FailedDeploymentEntrySchema = z.object({
  id: z.string().min(1),
  environment: EnvironmentSchema,
  releaseVersion: z.string().min(1),
  failedAt: z.number().int().nonnegative(),
});

export const FailedDeploymentsOutputSchema = z.object({
  deployments: z.array(FailedDeploymentEntrySchema),
});

export type FailedDeploymentsOutput = z.infer<typeof FailedDeploymentsOutputSchema>;
