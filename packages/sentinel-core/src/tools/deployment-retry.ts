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

export const ExecuteDeploymentRetryInputSchema = z
  .object({
    approvalGrantId: z.string().min(1),
    idempotencyKey: z.string().min(1),
    deploymentId: z.string().min(1),
  })
  .strict();

export type ExecuteDeploymentRetryInput = z.infer<typeof ExecuteDeploymentRetryInputSchema>;

/** status is always "succeeded" -- simulated execution is deterministic, never a coin flip. See docs/implementation-plan.md §2.10. */
export const DeploymentRetryExecuteResultSchema = z.object({
  deploymentId: z.string().min(1),
  environment: EnvironmentSchema,
  releaseVersion: z.string().min(1),
  status: z.literal("succeeded"),
});

export type DeploymentRetryExecuteResult = z.infer<typeof DeploymentRetryExecuteResultSchema>;
