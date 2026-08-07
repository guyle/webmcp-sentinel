import { z } from "zod";

export const DEPLOYMENT_STATUSES = ["pending", "succeeded", "failed"] as const;

export const DeploymentStatusSchema = z.enum(DEPLOYMENT_STATUSES);

export type DeploymentStatus = z.infer<typeof DeploymentStatusSchema>;
