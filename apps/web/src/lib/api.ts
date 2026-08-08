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

export class ApiError extends Error {
  readonly code: string;
  readonly correlationId: string | undefined;

  constructor(body: ApiErrorBody) {
    super(body.error.message);
    this.code = body.error.code;
    this.correlationId = body.correlationId;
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

  const body: unknown = await response.json();

  if (!response.ok) {
    throw new ApiError(body as ApiErrorBody);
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
