import { describe, expect, it } from "vitest";
import { ReleaseStatusInputSchema, ReleaseStatusOutputSchema } from "../../src/tools/release-status.js";
import { FailedDeploymentsInputSchema, FailedDeploymentsOutputSchema } from "../../src/tools/failed-deployments.js";
import { IncidentSummaryInputSchema, IncidentSummaryOutputSchema } from "../../src/tools/incident-summary.js";

describe("ReleaseStatusInputSchema", () => {
  it("accepts no filter", () => {
    expect(ReleaseStatusInputSchema.safeParse({}).success).toBe(true);
  });

  it("accepts a valid environment filter", () => {
    expect(ReleaseStatusInputSchema.safeParse({ environment: "production" }).success).toBe(true);
  });

  it("rejects an invalid environment", () => {
    expect(ReleaseStatusInputSchema.safeParse({ environment: "prod" }).success).toBe(false);
  });

  it("rejects unknown extra fields", () => {
    expect(ReleaseStatusInputSchema.safeParse({ environment: "production", extra: true }).success).toBe(false);
  });
});

describe("ReleaseStatusOutputSchema", () => {
  it("accepts a null activeRelease for an environment with no successful deployment", () => {
    const result = ReleaseStatusOutputSchema.safeParse({
      environments: [{ environment: "development", activeRelease: null, activeSince: null }],
    });
    expect(result.success).toBe(true);
  });
});

describe("FailedDeploymentsInputSchema", () => {
  it("rejects unknown extra fields", () => {
    expect(FailedDeploymentsInputSchema.safeParse({ status: "failed" }).success).toBe(false);
  });
});

describe("FailedDeploymentsOutputSchema", () => {
  it("accepts an empty deployments list", () => {
    expect(FailedDeploymentsOutputSchema.safeParse({ deployments: [] }).success).toBe(true);
  });
});

describe("IncidentSummaryInputSchema", () => {
  it("accepts environment and status filters together", () => {
    expect(IncidentSummaryInputSchema.safeParse({ environment: "production", status: "open" }).success).toBe(true);
  });

  it("rejects an invalid status", () => {
    expect(IncidentSummaryInputSchema.safeParse({ status: "closed" }).success).toBe(false);
  });
});

describe("IncidentSummaryOutputSchema", () => {
  it("requires containsUntrustedContent to be literally true", () => {
    expect(IncidentSummaryOutputSchema.safeParse({ incidents: [], containsUntrustedContent: true }).success).toBe(
      true,
    );
    expect(IncidentSummaryOutputSchema.safeParse({ incidents: [], containsUntrustedContent: false }).success).toBe(
      false,
    );
  });

  it("accepts an incident with comments", () => {
    const result = IncidentSummaryOutputSchema.safeParse({
      incidents: [
        {
          id: "incident-1",
          environment: "production",
          title: "Something broke",
          severity: "high",
          status: "open",
          createdAt: 1_700_000_000_000,
          comments: [{ author: "someone@example.com", body: "investigating", createdAt: 1_700_000_000_100 }],
        },
      ],
      containsUntrustedContent: true,
    });
    expect(result.success).toBe(true);
  });
});
