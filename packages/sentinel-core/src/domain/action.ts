import { z } from "zod";

/**
 * Actions are the canonical, server-known names of write-intent operations —
 * distinct from the WebMCP tool names that expose them (`prepare_deployment_retry`
 * exposes the `deployment_retry` action). Policy and audit are written in terms
 * of Actions, never tool names.
 *
 * Read operations do not have Actions here: they carry no environment-dependent
 * risk, never enter the approval pipeline, and their audit-event `action` field
 * is a free-form tool identifier (see audit/audit-event.ts) rather than a member
 * of this closed set.
 */
export const WRITE_ACTIONS = ["deployment_retry", "incident_creation", "release_rollback"] as const;

export const WriteActionSchema = z.enum(WRITE_ACTIONS);

export type WriteAction = z.infer<typeof WriteActionSchema>;
