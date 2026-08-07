import { z } from "zod";

export const IDEMPOTENCY_REPLAY_POLICIES = ["return-cached", "reject"] as const;

export const IdempotencyReplayPolicySchema = z.enum(IDEMPOTENCY_REPLAY_POLICIES);

export type IdempotencyReplayPolicy = z.infer<typeof IdempotencyReplayPolicySchema>;

export interface SecurityPolicyConfig {
  /**
   * When a final write execution is resubmitted with an Idempotency Key that
   * was already used successfully: "return-cached" replays the original
   * result with no second execution; "reject" hard-errors instead. Approval
   * Grant single-use rejection is unaffected by this setting -- it is a fixed
   * invariant, never configurable.
   */
  readonly idempotencyReplayPolicy: IdempotencyReplayPolicy;
  readonly approvalRequestExpiryMs: number;
  readonly approvalGrantExpiryMs: number;
}

export const DEFAULT_SECURITY_POLICY_CONFIG: SecurityPolicyConfig = {
  idempotencyReplayPolicy: "return-cached",
  approvalRequestExpiryMs: 15 * 60 * 1000,
  approvalGrantExpiryMs: 5 * 60 * 1000,
};

const SecurityPolicyEnvSchema = z.object({
  IDEMPOTENCY_REPLAY_POLICY: IdempotencyReplayPolicySchema.optional(),
  APPROVAL_REQUEST_EXPIRY_MS: z.coerce.number().int().positive().optional(),
  APPROVAL_GRANT_EXPIRY_MS: z.coerce.number().int().positive().optional(),
});

/**
 * Reads policy overrides from an already-captured env snapshot -- never
 * `process.env` itself. Config is a value, resolved once at the server's
 * entry point and passed in, not read ambiently from deep inside request
 * handlers or from sentinel-core (which has no Node-process dependency).
 */
export function loadSecurityPolicyConfig(env: Readonly<Record<string, string | undefined>>): SecurityPolicyConfig {
  const overrides = SecurityPolicyEnvSchema.parse(env);

  return {
    idempotencyReplayPolicy: overrides.IDEMPOTENCY_REPLAY_POLICY ?? DEFAULT_SECURITY_POLICY_CONFIG.idempotencyReplayPolicy,
    approvalRequestExpiryMs: overrides.APPROVAL_REQUEST_EXPIRY_MS ?? DEFAULT_SECURITY_POLICY_CONFIG.approvalRequestExpiryMs,
    approvalGrantExpiryMs: overrides.APPROVAL_GRANT_EXPIRY_MS ?? DEFAULT_SECURITY_POLICY_CONFIG.approvalGrantExpiryMs,
  };
}
