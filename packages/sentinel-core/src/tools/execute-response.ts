import { z } from "zod";

/**
 * The response shape every execute_* endpoint returns. Also the shape
 * cached verbatim in an idempotency record, so a safe replay returns
 * byte-identical output to the original call.
 */
export const ExecuteResponseSchema = z.object({
  correlationId: z.string().min(1),
  result: z.record(z.string(), z.unknown()),
});

export type ExecuteResponse = z.infer<typeof ExecuteResponseSchema>;
