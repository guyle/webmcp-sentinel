import { sql } from "drizzle-orm";
import { check, foreignKey, integer, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";
import {
  ENVIRONMENTS,
  RISK_CATEGORIES,
  SAFE_ERROR_CODES,
  SCOPES,
  WRITE_ACTIONS,
  AUDIT_EVENT_TYPES,
  REQUEST_SOURCES,
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  DEPLOYMENT_STATUSES,
  APPROVAL_REQUEST_STATUSES,
  type Scope,
} from "sentinel-core";

// No column here defaults to CURRENT_TIMESTAMP or any other SQL-side value --
// every timestamp is written by application code from an injected Clock. See
// docs/implementation-plan.md §2.8.

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  name: text("name").notNull(),
  scopes: text("scopes", { mode: "json" }).$type<Scope[]>().notNull(),
  createdAt: integer("created_at").notNull(),
});

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (t) => [foreignKey({ columns: [t.userId], foreignColumns: [users.id], name: "sessions_user_id_fk" })],
);

export const releases = sqliteTable("releases", {
  id: text("id").primaryKey(),
  version: text("version").notNull().unique(),
  createdAt: integer("created_at").notNull(),
});

export const deployments = sqliteTable(
  "deployments",
  {
    id: text("id").primaryKey(),
    releaseId: text("release_id").notNull(),
    environment: text("environment", { enum: ENVIRONMENTS }).notNull(),
    status: text("status", { enum: DEPLOYMENT_STATUSES }).notNull(),
    triggeredByUserId: text("triggered_by_user_id").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.releaseId], foreignColumns: [releases.id], name: "deployments_release_id_fk" }),
    foreignKey({
      columns: [t.triggeredByUserId],
      foreignColumns: [users.id],
      name: "deployments_triggered_by_user_id_fk",
    }),
    check("deployments_environment_check", sql`${t.environment} IN ${sql.raw(inClause(ENVIRONMENTS))}`),
    check("deployments_status_check", sql`${t.status} IN ${sql.raw(inClause(DEPLOYMENT_STATUSES))}`),
  ],
);

export const incidents = sqliteTable(
  "incidents",
  {
    id: text("id").primaryKey(),
    environment: text("environment", { enum: ENVIRONMENTS }).notNull(),
    deploymentId: text("deployment_id"),
    title: text("title").notNull(),
    severity: text("severity", { enum: INCIDENT_SEVERITIES }).notNull(),
    status: text("status", { enum: INCIDENT_STATUSES }).notNull(),
    createdByUserId: text("created_by_user_id").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.deploymentId], foreignColumns: [deployments.id], name: "incidents_deployment_id_fk" }),
    foreignKey({
      columns: [t.createdByUserId],
      foreignColumns: [users.id],
      name: "incidents_created_by_user_id_fk",
    }),
    check("incidents_environment_check", sql`${t.environment} IN ${sql.raw(inClause(ENVIRONMENTS))}`),
    check("incidents_severity_check", sql`${t.severity} IN ${sql.raw(inClause(INCIDENT_SEVERITIES))}`),
    check("incidents_status_check", sql`${t.status} IN ${sql.raw(inClause(INCIDENT_STATUSES))}`),
  ],
);

export const comments = sqliteTable(
  "comments",
  {
    id: text("id").primaryKey(),
    incidentId: text("incident_id").notNull(),
    // Free text, not a user reference: incident comments may come from
    // automated/external sources, not only authenticated users. This is also
    // the canonical source of untrusted, potentially adversarial content in
    // this project -- see CONTEXT.md "Comment".
    author: text("author").notNull(),
    body: text("body").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [foreignKey({ columns: [t.incidentId], foreignColumns: [incidents.id], name: "comments_incident_id_fk" })],
);

export const approvalRequests = sqliteTable(
  "approval_requests",
  {
    id: text("id").primaryKey(),
    correlationId: text("correlation_id").notNull(),
    action: text("action", { enum: WRITE_ACTIONS }).notNull(),
    environment: text("environment", { enum: ENVIRONMENTS }).notNull(),
    targetId: text("target_id").notNull(),
    requestedByUserId: text("requested_by_user_id").notNull(),
    riskCategory: text("risk_category", { enum: RISK_CATEGORIES }).notNull(),
    requiredScope: text("required_scope", { enum: SCOPES }).notNull(),
    parameters: text("parameters", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    parameterHash: text("parameter_hash").notNull(),
    impactPreview: text("impact_preview", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    status: text("status", { enum: APPROVAL_REQUEST_STATUSES }).notNull(),
    expiresAt: integer("expires_at").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.requestedByUserId],
      foreignColumns: [users.id],
      name: "approval_requests_requested_by_user_id_fk",
    }),
    check("approval_requests_action_check", sql`${t.action} IN ${sql.raw(inClause(WRITE_ACTIONS))}`),
    check("approval_requests_environment_check", sql`${t.environment} IN ${sql.raw(inClause(ENVIRONMENTS))}`),
    check("approval_requests_risk_category_check", sql`${t.riskCategory} IN ${sql.raw(inClause(RISK_CATEGORIES))}`),
    check("approval_requests_required_scope_check", sql`${t.requiredScope} IN ${sql.raw(inClause(SCOPES))}`),
    check(
      "approval_requests_status_check",
      sql`${t.status} IN ${sql.raw(inClause(APPROVAL_REQUEST_STATUSES))}`,
    ),
  ],
);

export const approvalGrants = sqliteTable(
  "approval_grants",
  {
    // The grant token IS the primary key -- there is no separate internal id
    // vs. external token. See CONTEXT.md "Approval Grant".
    id: text("id").primaryKey(),
    approvalRequestId: text("approval_request_id").notNull().unique(),
    approvedByUserId: text("approved_by_user_id").notNull(),
    parameterHash: text("parameter_hash").notNull(),
    riskCategory: text("risk_category", { enum: RISK_CATEGORIES }).notNull(),
    // Required (enforced by application code, not a DB constraint) when
    // riskCategory is write_high.
    approvalReason: text("approval_reason"),
    correlationId: text("correlation_id").notNull(),
    expiresAt: integer("expires_at").notNull(),
    // Null until the execute endpoint atomically consumes this grant via
    // UPDATE ... WHERE consumed_at IS NULL. See docs/implementation-plan.md §5.
    consumedAt: integer("consumed_at"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.approvalRequestId],
      foreignColumns: [approvalRequests.id],
      name: "approval_grants_approval_request_id_fk",
    }),
    foreignKey({
      columns: [t.approvedByUserId],
      foreignColumns: [users.id],
      name: "approval_grants_approved_by_user_id_fk",
    }),
    check("approval_grants_risk_category_check", sql`${t.riskCategory} IN ${sql.raw(inClause(RISK_CATEGORIES))}`),
  ],
);

export const idempotencyRecords = sqliteTable(
  "idempotency_records",
  {
    id: text("id").primaryKey(),
    idempotencyKey: text("idempotency_key").notNull(),
    userId: text("user_id").notNull(),
    action: text("action", { enum: WRITE_ACTIONS }).notNull(),
    targetId: text("target_id").notNull(),
    // Copied from the Approval Grant being consumed, so a replayed call can
    // still be audited under the same logical action's correlation ID even
    // when it short-circuits before the grant itself is loaded.
    correlationId: text("correlation_id").notNull(),
    result: text("result", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.userId], foreignColumns: [users.id], name: "idempotency_records_user_id_fk" }),
    // Keys are scoped per user/action/target, never global -- one user
    // replaying another user's key string is simply a different record, not
    // a collision. See docs/implementation-plan.md §4 row 17.
    unique("idempotency_records_scope_key_unique").on(t.userId, t.action, t.targetId, t.idempotencyKey),
    check("idempotency_records_action_check", sql`${t.action} IN ${sql.raw(inClause(WRITE_ACTIONS))}`),
  ],
);

export const auditEvents = sqliteTable(
  "audit_events",
  {
    id: text("id").primaryKey(),
    correlationId: text("correlation_id").notNull(),
    eventType: text("event_type", { enum: AUDIT_EVENT_TYPES }).notNull(),
    occurredAt: integer("occurred_at").notNull(),
    // Null for pre-authentication events (bad session, failed CSRF check) --
    // there is no actor to attribute them to.
    actorId: text("actor_id"),
    requestSource: text("request_source", { enum: REQUEST_SOURCES }).notNull(),
    action: text("action").notNull(),
    riskCategory: text("risk_category", { enum: RISK_CATEGORIES }),
    targetResourceIds: text("target_resource_ids", { mode: "json" }).$type<string[]>().notNull(),
    parameterHash: text("parameter_hash"),
    policyDecision: text("policy_decision", { enum: ["allow", "deny"] }),
    approvalRequestId: text("approval_request_id"),
    approvalGrantId: text("approval_grant_id"),
    outcome: text("outcome", { enum: ["success", "failure"] }),
    safeErrorCode: text("safe_error_code", { enum: SAFE_ERROR_CODES }),
  },
  (t) => [
    foreignKey({ columns: [t.actorId], foreignColumns: [users.id], name: "audit_events_actor_id_fk" }),
    foreignKey({
      columns: [t.approvalRequestId],
      foreignColumns: [approvalRequests.id],
      name: "audit_events_approval_request_id_fk",
    }),
    foreignKey({
      columns: [t.approvalGrantId],
      foreignColumns: [approvalGrants.id],
      name: "audit_events_approval_grant_id_fk",
    }),
    check("audit_events_event_type_check", sql`${t.eventType} IN ${sql.raw(inClause(AUDIT_EVENT_TYPES))}`),
    check("audit_events_request_source_check", sql`${t.requestSource} IN ${sql.raw(inClause(REQUEST_SOURCES))}`),
    check("audit_events_risk_category_check", sql`${t.riskCategory} IN ${sql.raw(inClause(RISK_CATEGORIES))} OR ${t.riskCategory} IS NULL`),
    check("audit_events_policy_decision_check", sql`${t.policyDecision} IN ('allow', 'deny') OR ${t.policyDecision} IS NULL`),
    check("audit_events_outcome_check", sql`${t.outcome} IN ('success', 'failure') OR ${t.outcome} IS NULL`),
    check(
      "audit_events_safe_error_code_check",
      sql`${t.safeErrorCode} IN ${sql.raw(inClause(SAFE_ERROR_CODES))} OR ${t.safeErrorCode} IS NULL`,
    ),
  ],
);

function inClause(values: readonly string[]): string {
  return `(${values.map((value) => `'${value}'`).join(", ")})`;
}
