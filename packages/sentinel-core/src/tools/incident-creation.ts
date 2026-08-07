import { z } from "zod";
import { EnvironmentSchema } from "../domain/environment.js";
import { IncidentSeveritySchema } from "../domain/incident.js";

export const PrepareIncidentCreationInputSchema = z
  .object({
    environment: EnvironmentSchema,
    title: z.string().min(1).max(200),
    severity: IncidentSeveritySchema,
    deploymentId: z.string().min(1).optional(),
  })
  .strict();

export type PrepareIncidentCreationInput = z.infer<typeof PrepareIncidentCreationInputSchema>;

export const IncidentCreationImpactPreviewSchema = z.object({
  environment: EnvironmentSchema,
  title: z.string().min(1),
  severity: IncidentSeveritySchema,
  linkedDeployment: z
    .object({
      id: z.string().min(1),
      releaseVersion: z.string().min(1),
    })
    .nullable(),
});

export type IncidentCreationImpactPreview = z.infer<typeof IncidentCreationImpactPreviewSchema>;

export const ExecuteIncidentCreationInputSchema = z
  .object({
    approvalGrantId: z.string().min(1),
    idempotencyKey: z.string().min(1),
    environment: EnvironmentSchema,
    title: z.string().min(1).max(200),
    severity: IncidentSeveritySchema,
    deploymentId: z.string().min(1).optional(),
  })
  .strict();

export type ExecuteIncidentCreationInput = z.infer<typeof ExecuteIncidentCreationInputSchema>;

export const IncidentCreationExecuteResultSchema = z.object({
  incidentId: z.string().min(1),
  environment: EnvironmentSchema,
  title: z.string().min(1),
  severity: IncidentSeveritySchema,
  status: z.literal("open"),
});

export type IncidentCreationExecuteResult = z.infer<typeof IncidentCreationExecuteResultSchema>;
