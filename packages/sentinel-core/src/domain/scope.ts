import { z } from "zod";

export const SCOPES = [
  "release:read",
  "deployment:retry",
  "incident:create",
  "staging:rollback",
  "production:rollback",
] as const;

export const ScopeSchema = z.enum(SCOPES);

export type Scope = z.infer<typeof ScopeSchema>;
