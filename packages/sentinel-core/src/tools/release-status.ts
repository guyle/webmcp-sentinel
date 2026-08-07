import { z } from "zod";
import { EnvironmentSchema } from "../domain/environment.js";

export const ReleaseStatusInputSchema = z
  .object({
    environment: EnvironmentSchema.optional(),
  })
  .strict();

export type ReleaseStatusInput = z.infer<typeof ReleaseStatusInputSchema>;

/** "Active" is derived (the most recent succeeded Deployment), so this is bounded to one entry per Environment -- at most 3, never a list query. */
export const ReleaseStatusEntrySchema = z.object({
  environment: EnvironmentSchema,
  activeRelease: z
    .object({
      id: z.string().min(1),
      version: z.string().min(1),
    })
    .nullable(),
  activeSince: z.number().int().nonnegative().nullable(),
});

export const ReleaseStatusOutputSchema = z.object({
  environments: z.array(ReleaseStatusEntrySchema),
});

export type ReleaseStatusOutput = z.infer<typeof ReleaseStatusOutputSchema>;
