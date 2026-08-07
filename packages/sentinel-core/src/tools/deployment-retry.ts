import { z } from "zod";
import { EnvironmentSchema } from "../domain/environment.js";

export const PrepareDeploymentRetryInputSchema = z
  .object({
    deploymentId: z.string().min(1),
  })
  .strict();

export type PrepareDeploymentRetryInput = z.infer<typeof PrepareDeploymentRetryInputSchema>;

export const DeploymentRetryImpactPreviewSchema = z.object({
  environment: EnvironmentSchema,
  release: z.object({
    id: z.string().min(1),
    version: z.string().min(1),
  }),
  previousAttempt: z.object({
    deploymentId: z.string().min(1),
    failedAt: z.number().int().nonnegative(),
  }),
});

export type DeploymentRetryImpactPreview = z.infer<typeof DeploymentRetryImpactPreviewSchema>;
