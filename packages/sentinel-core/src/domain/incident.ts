import { z } from "zod";

export const INCIDENT_SEVERITIES = ["low", "medium", "high", "critical"] as const;

export const IncidentSeveritySchema = z.enum(INCIDENT_SEVERITIES);

export type IncidentSeverity = z.infer<typeof IncidentSeveritySchema>;

export const INCIDENT_STATUSES = ["open", "resolved"] as const;

export const IncidentStatusSchema = z.enum(INCIDENT_STATUSES);

export type IncidentStatus = z.infer<typeof IncidentStatusSchema>;
