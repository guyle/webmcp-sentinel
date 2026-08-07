import { createHash } from "node:crypto";
import type { WriteAction } from "../domain/action.js";
import type { Environment } from "../domain/environment.js";
import { canonicalize } from "./canonicalize.js";

export interface BindingInput {
  readonly action: WriteAction;
  readonly environment: Environment;
  readonly targetId: string;
  readonly parameters: Readonly<Record<string, unknown>>;
}

/**
 * SHA-256 over the canonicalized {action, environment, targetId, parameters}
 * tuple together, not the parameters alone -- so both a target-substitution
 * and a parameter-substitution attempt after approval fail the comparison at
 * execution time. See docs/adr/0001-architecture.md for why SHA-256 is sound
 * here, including under a post-quantum threat model.
 */
export function computeBindingHash(input: BindingInput): string {
  const canonical = canonicalize(input);
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}
