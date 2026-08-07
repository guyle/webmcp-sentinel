import type { SafeErrorCode } from "./safe-error-code.js";

export type PolicyDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reasonCode: SafeErrorCode };
