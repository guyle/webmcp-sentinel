import type {
  ReleaseStatusOutput,
  FailedDeploymentsOutput,
  IncidentSummaryOutput,
  PrepareResponse,
  ExecuteResponse,
  ApprovalRequestView,
  ApproveResponse,
  DenyResponse,
  ReleasesListResponse,
  AuditTraceResponse,
  AuditRecentResponse,
  Environment,
  IncidentSeverity,
} from "sentinel-core";

/** "webmcp" is used only by apps/web/src/webmcp -- every other call site defaults to "ui". Purely descriptive, never read by policy (see docs/implementation-plan.md §1.4). */
export type RequestSourceHeader = "ui" | "webmcp";

export interface ApiErrorBody {
  readonly error: { readonly code: string; readonly message: string };
  readonly correlationId?: string;
}

function isErrorBody(value: unknown): value is ApiErrorBody {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as ApiErrorBody).error?.message === "string" &&
    typeof (value as ApiErrorBody).error?.code === "string"
  );
}

export class ApiError extends Error {
  readonly code: string;
  readonly correlationId: string | undefined;

  /**
   * Tolerates a response that isn't one of the server's own JSON error
   * envelopes -- an intermediary can return an HTML 502, and reading
   * `.error.message` off that used to throw a TypeError that masked the
   * real failure.
   */
  constructor(body: unknown, status: number) {
    super(isErrorBody(body) ? body.error.message : `Request failed with status ${status}.`);
    this.code = isErrorBody(body) ? body.error.code : "UNKNOWN";
    this.correlationId = isErrorBody(body) ? body.correlationId : undefined;
  }
}

async function apiFetch<T>(path: string, init: RequestInit | undefined, requestSource: RequestSourceHeader): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      "X-Request-Source": requestSource,
      ...init?.headers,
    },
  });

  // Read as text first: a 204 (logout) carries no body, and calling
  // response.json() on it rejects with a SyntaxError. That rejection used to
  // propagate as a silent failure -- logout left the client believing it was
  // still signed in even though the server had already destroyed the session.
  const raw = await response.text();
  const body: unknown = raw.length > 0 ? JSON.parse(raw) : undefined;

  if (!response.ok) {
    throw new ApiError(body, response.status);
  }

  return body as T;
}

function get<T>(path: string, requestSource: RequestSourceHeader = "ui"): Promise<T> {
  return apiFetch<T>(path, { method: "GET" }, requestSource);
}

function post<T>(path: string, body: unknown, requestSource: RequestSourceHeader = "ui"): Promise<T> {
  return apiFetch<T>(path, { method: "POST", body: JSON.stringify(body) }, requestSource);
}

// --- Auth ---

export interface CurrentUser {
  readonly userId: string;
  readonly email: string;
  readonly name: string;
  readonly scopes: readonly string[];
}

export function login(email: string, password: string): Promise<{ user: { id: string; email: string; name: string; scopes: string[] } }> {
  return post("/api/auth/login", { email, password });
}

export function logout(): Promise<void> {
  return post("/api/auth/logout", {});
}

export function fetchCurrentUser(): Promise<{ user: CurrentUser }> {
  return get("/api/auth/me");
}

// --- Read tools ---

export function fetchReleaseStatus(
  environment?: Environment,
  requestSource: RequestSourceHeader = "ui",
): Promise<{ correlationId: string; data: ReleaseStatusOutput }> {
  const query = environment ? `?environment=${environment}` : "";
  return get(`/api/tools/release-status${query}`, requestSource);
}

export function fetchFailedDeployments(
  environment?: Environment,
  requestSource: RequestSourceHeader = "ui",
): Promise<{ correlationId: string; data: FailedDeploymentsOutput }> {
  const query = environment ? `?environment=${environment}` : "";
  return get(`/api/tools/failed-deployments${query}`, requestSource);
}

export function fetchIncidentSummary(
  params?: { environment?: Environment; status?: "open" | "resolved" },
  requestSource: RequestSourceHeader = "ui",
): Promise<{ correlationId: string; data: IncidentSummaryOutput }> {
  const search = new URLSearchParams();
  if (params?.environment) search.set("environment", params.environment);
  if (params?.status) search.set("status", params.status);
  const query = search.toString();
  return get(`/api/tools/incident-summary${query ? `?${query}` : ""}`, requestSource);
}

// --- Write-intent tools: prepare ---

export function prepareDeploymentRetry(deploymentId: string, requestSource: RequestSourceHeader = "ui"): Promise<PrepareResponse> {
  return post("/api/tools/deployment-retry/prepare", { deploymentId }, requestSource);
}

export function prepareReleaseRollback(
  environment: Environment,
  releaseId: string,
  requestSource: RequestSourceHeader = "ui",
): Promise<PrepareResponse> {
  return post("/api/tools/release-rollback/prepare", { environment, releaseId }, requestSource);
}

export function prepareIncidentCreation(
  params: { environment: Environment; title: string; severity: IncidentSeverity; deploymentId?: string },
  requestSource: RequestSourceHeader = "ui",
): Promise<PrepareResponse> {
  return post("/api/tools/incident-creation/prepare", params, requestSource);
}

// --- Write-intent tools: execute ---

export function executeDeploymentRetry(params: {
  approvalGrantId: string;
  idempotencyKey: string;
  deploymentId: string;
}): Promise<ExecuteResponse> {
  return post("/api/tools/deployment-retry/execute", params);
}

export function executeReleaseRollback(params: {
  approvalGrantId: string;
  idempotencyKey: string;
  environment: Environment;
  releaseId: string;
}): Promise<ExecuteResponse> {
  return post("/api/tools/release-rollback/execute", params);
}

export function executeIncidentCreation(params: {
  approvalGrantId: string;
  idempotencyKey: string;
  environment: Environment;
  title: string;
  severity: IncidentSeverity;
  deploymentId?: string;
}): Promise<ExecuteResponse> {
  return post("/api/tools/incident-creation/execute", params);
}

// --- Approval review ---

export function fetchApprovalRequest(id: string): Promise<ApprovalRequestView> {
  return get(`/api/approval-requests/${id}`);
}

export function approveRequest(id: string, reason?: string): Promise<ApproveResponse> {
  return post(`/api/approval-requests/${id}/approve`, reason ? { reason } : {});
}

export function denyRequest(id: string): Promise<DenyResponse> {
  return post(`/api/approval-requests/${id}/deny`, {});
}

// --- UI support ---

export function fetchReleases(): Promise<ReleasesListResponse> {
  return get("/api/releases");
}

export function fetchAuditTrace(correlationId: string): Promise<AuditTraceResponse> {
  return get(`/api/audit?correlationId=${encodeURIComponent(correlationId)}`);
}

export function fetchRecentAuditTraces(): Promise<AuditRecentResponse> {
  return get("/api/audit/recent");
}
