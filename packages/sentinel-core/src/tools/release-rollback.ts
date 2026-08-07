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
