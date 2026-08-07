import { z } from "zod";

/**
 * Backs GET /api/releases -- UI-support data for the web app's rollback
 * picker, NOT one of the brief's three read tools and never registered with
 * WebMCP in Phase 9. Eligibility for a specific environment is still decided
 * only by prepare_release_rollback server-side; this just lists candidates
 * for a human to pick from.
 */
export const ReleaseListEntrySchema = z.object({
  id: z.string().min(1),
  version: z.string().min(1),
  createdAt: z.number().int().nonnegative(),
});

export const ReleasesListResponseSchema = z.object({
  releases: z.array(ReleaseListEntrySchema),
});

export type ReleasesListResponse = z.infer<typeof ReleasesListResponseSchema>;
