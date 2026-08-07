import { z } from "zod";
import { EnvironmentSchema } from "../domain/environment.js";

export const PrepareReleaseRollbackInputSchema = z
  .object({
    environment: EnvironmentSchema,
    releaseId: z.string().min(1),
  })
  .strict();

export type PrepareReleaseRollbackInput = z.infer<typeof PrepareReleaseRollbackInputSchema>;

export const ReleaseRollbackImpactPreviewSchema = z.object({
  environment: EnvironmentSchema,
  currentActiveRelease: z
    .object({
      id: z.string().min(1),
      version: z.string().min(1),
    })
    .nullable(),
  targetRelease: z.object({
    id: z.string().min(1),
    version: z.string().min(1),
  }),
  targetReleaseLastSucceededAt: z.number().int().nonnegative(),
});

export type ReleaseRollbackImpactPreview = z.infer<typeof ReleaseRollbackImpactPreviewSchema>;

export const ExecuteReleaseRollbackInputSchema = z
  .object({
    approvalGrantId: z.string().min(1),
    idempotencyKey: z.string().min(1),
    environment: EnvironmentSchema,
    releaseId: z.string().min(1),
  })
  .strict();

export type ExecuteReleaseRollbackInput = z.infer<typeof ExecuteReleaseRollbackInputSchema>;

/** status is always "succeeded" -- simulated execution is deterministic, never a coin flip. See docs/implementation-plan.md §2.10. */
export const ReleaseRollbackExecuteResultSchema = z.object({
  deploymentId: z.string().min(1),
  environment: EnvironmentSchema,
  releaseVersion: z.string().min(1),
  status: z.literal("succeeded"),
});

export type ReleaseRollbackExecuteResult = z.infer<typeof ReleaseRollbackExecuteResultSchema>;
