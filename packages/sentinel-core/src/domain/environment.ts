import { z } from "zod";

export const ENVIRONMENTS = ["development", "staging", "production"] as const;

export const EnvironmentSchema = z.enum(ENVIRONMENTS);

export type Environment = z.infer<typeof EnvironmentSchema>;
