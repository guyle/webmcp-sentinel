import type { Agent } from "supertest";
import { TRUSTED_ORIGIN, type TestHarness } from "./harness.js";

export function authedPost(agent: Agent, path: string) {
  return agent.post(path).set("Origin", TRUSTED_ORIGIN).set("Sec-Fetch-Site", "same-origin");
}

export interface GrantedFixture {
  readonly approvalRequestId: string;
  readonly approvalGrantId: string;
  readonly correlationId: string;
}

/** Prepares and approves an action end-to-end via the real HTTP endpoints, returning a ready-to-consume grant. */
export async function prepareAndApprove(
  harness: TestHarness,
  params: {
    asEmail: string;
    preparePath: string;
    prepareBody: Record<string, unknown>;
    reason?: string;
  },
): Promise<GrantedFixture> {
  const agent = await harness.as(params.asEmail);

  const prepareResponse = await authedPost(agent, params.preparePath).send(params.prepareBody);
  if (prepareResponse.status !== 201) {
    throw new Error(`prepare failed unexpectedly: ${prepareResponse.status} ${JSON.stringify(prepareResponse.body)}`);
  }
  const approvalRequestId: string = prepareResponse.body.approvalRequestId;

  const approveResponse = await authedPost(agent, `/api/approval-requests/${approvalRequestId}/approve`).send(
    params.reason ? { reason: params.reason } : {},
  );
  if (approveResponse.status !== 201) {
    throw new Error(`approve failed unexpectedly: ${approveResponse.status} ${JSON.stringify(approveResponse.body)}`);
  }

  return {
    approvalRequestId,
    approvalGrantId: approveResponse.body.approvalGrantId,
    correlationId: approveResponse.body.correlationId,
  };
}
