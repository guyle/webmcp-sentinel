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
  Environment,
  IncidentSeverity,
} from "sentinel-core";

export type RequestSourceHeader = "ui";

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

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      "X-Request-Source": "ui" satisfies RequestSourceHeader,
      ...init?.headers,
    },
  });

  const body: unknown = await response.json();

  if (!response.ok) {
    throw new ApiError(body as ApiErrorBody);
  }

  return body as T;
}

function get<T>(path: string): Promise<T> {
  return apiFetch<T>(path, { method: "GET" });
}

function post<T>(path: string, body: unknown): Promise<T> {
  return apiFetch<T>(path, { method: "POST", body: JSON.stringify(body) });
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

export function fetchReleaseStatus(environment?: Environment): Promise<{ correlationId: string; data: ReleaseStatusOutput }> {
  const query = environment ? `?environment=${environment}` : "";
  return get(`/api/tools/release-status${query}`);
}

export function fetchFailedDeployments(environment?: Environment): Promise<{ correlationId: string; data: FailedDeploymentsOutput }> {
  const query = environment ? `?environment=${environment}` : "";
  return get(`/api/tools/failed-deployments${query}`);
}

export function fetchIncidentSummary(params?: {
  environment?: Environment;
  status?: "open" | "resolved";
}): Promise<{ correlationId: string; data: IncidentSummaryOutput }> {
  const search = new URLSearchParams();
  if (params?.environment) search.set("environment", params.environment);
  if (params?.status) search.set("status", params.status);
  const query = search.toString();
  return get(`/api/tools/incident-summary${query ? `?${query}` : ""}`);
}

// --- Write-intent tools: prepare ---

export function prepareDeploymentRetry(deploymentId: string): Promise<PrepareResponse> {
  return post("/api/tools/deployment-retry/prepare", { deploymentId });
}

export function prepareReleaseRollback(environment: Environment, releaseId: string): Promise<PrepareResponse> {
  return post("/api/tools/release-rollback/prepare", { environment, releaseId });
}

export function prepareIncidentCreation(params: {
  environment: Environment;
  title: string;
  severity: IncidentSeverity;
  deploymentId?: string;
}): Promise<PrepareResponse> {
  return post("/api/tools/incident-creation/prepare", params);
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
