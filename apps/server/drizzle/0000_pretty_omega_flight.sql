CREATE TABLE `approval_grants` (
	`id` text PRIMARY KEY NOT NULL,
	`approval_request_id` text NOT NULL,
	`approved_by_user_id` text NOT NULL,
	`parameter_hash` text NOT NULL,
	`risk_category` text NOT NULL,
	`approval_reason` text,
	`correlation_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`consumed_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`approval_request_id`) REFERENCES `approval_requests`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`approved_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "approval_grants_risk_category_check" CHECK("approval_grants"."risk_category" IN ('read', 'write_low', 'write_high'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `approval_grants_approval_request_id_unique` ON `approval_grants` (`approval_request_id`);--> statement-breakpoint
CREATE TABLE `approval_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`correlation_id` text NOT NULL,
	`action` text NOT NULL,
	`environment` text NOT NULL,
	`target_id` text NOT NULL,
	`requested_by_user_id` text NOT NULL,
	`risk_category` text NOT NULL,
	`required_scope` text NOT NULL,
	`parameters` text NOT NULL,
	`parameter_hash` text NOT NULL,
	`impact_preview` text NOT NULL,
	`status` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`requested_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "approval_requests_action_check" CHECK("approval_requests"."action" IN ('deployment_retry', 'incident_creation', 'release_rollback')),
	CONSTRAINT "approval_requests_environment_check" CHECK("approval_requests"."environment" IN ('development', 'staging', 'production')),
	CONSTRAINT "approval_requests_risk_category_check" CHECK("approval_requests"."risk_category" IN ('read', 'write_low', 'write_high')),
	CONSTRAINT "approval_requests_required_scope_check" CHECK("approval_requests"."required_scope" IN ('release:read', 'deployment:retry', 'incident:create', 'staging:rollback', 'production:rollback')),
	CONSTRAINT "approval_requests_status_check" CHECK("approval_requests"."status" IN ('pending', 'approved', 'denied', 'expired'))
);
--> statement-breakpoint
CREATE TABLE `audit_events` (
	`id` text PRIMARY KEY NOT NULL,
	`correlation_id` text NOT NULL,
	`event_type` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`actor_id` text,
	`request_source` text NOT NULL,
	`action` text NOT NULL,
	`risk_category` text,
	`target_resource_ids` text NOT NULL,
	`parameter_hash` text,
	`policy_decision` text,
	`approval_request_id` text,
	`approval_grant_id` text,
	`outcome` text,
	`safe_error_code` text,
	FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`approval_request_id`) REFERENCES `approval_requests`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`approval_grant_id`) REFERENCES `approval_grants`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "audit_events_event_type_check" CHECK("audit_events"."event_type" IN ('action_requested', 'validation_result', 'authorization_decision', 'policy_decision', 'approval_request_created', 'approval_granted', 'approval_denied', 'approval_expired', 'approval_consumed', 'write_attempted', 'write_succeeded', 'write_failed')),
	CONSTRAINT "audit_events_request_source_check" CHECK("audit_events"."request_source" IN ('ui', 'webmcp', 'api')),
	CONSTRAINT "audit_events_risk_category_check" CHECK("audit_events"."risk_category" IN ('read', 'write_low', 'write_high') OR "audit_events"."risk_category" IS NULL),
	CONSTRAINT "audit_events_policy_decision_check" CHECK("audit_events"."policy_decision" IN ('allow', 'deny') OR "audit_events"."policy_decision" IS NULL),
	CONSTRAINT "audit_events_outcome_check" CHECK("audit_events"."outcome" IN ('success', 'failure') OR "audit_events"."outcome" IS NULL),
	CONSTRAINT "audit_events_safe_error_code_check" CHECK("audit_events"."safe_error_code" IN ('UNAUTHENTICATED', 'CSRF_VALIDATION_FAILED', 'VALIDATION_ERROR', 'INSUFFICIENT_SCOPE', 'ACTION_NOT_ALLOWED', 'INVALID_STATE_TRANSITION', 'NOT_FOUND', 'APPROVAL_REQUEST_EXPIRED', 'APPROVAL_REQUEST_NOT_PENDING', 'APPROVAL_REASON_REQUIRED', 'GRANT_INVALID', 'GRANT_EXPIRED', 'GRANT_ALREADY_CONSUMED', 'GRANT_USER_MISMATCH', 'GRANT_BINDING_MISMATCH', 'IDEMPOTENCY_KEY_REPLAY_REJECTED', 'INTERNAL_ERROR') OR "audit_events"."safe_error_code" IS NULL)
);
--> statement-breakpoint
CREATE TABLE `comments` (
	`id` text PRIMARY KEY NOT NULL,
	`incident_id` text NOT NULL,
	`author` text NOT NULL,
	`body` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`incident_id`) REFERENCES `incidents`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `deployments` (
	`id` text PRIMARY KEY NOT NULL,
	`release_id` text NOT NULL,
	`environment` text NOT NULL,
	`status` text NOT NULL,
	`triggered_by_user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`release_id`) REFERENCES `releases`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`triggered_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "deployments_environment_check" CHECK("deployments"."environment" IN ('development', 'staging', 'production')),
	CONSTRAINT "deployments_status_check" CHECK("deployments"."status" IN ('pending', 'succeeded', 'failed'))
);
--> statement-breakpoint
CREATE TABLE `idempotency_records` (
	`id` text PRIMARY KEY NOT NULL,
	`idempotency_key` text NOT NULL,
	`user_id` text NOT NULL,
	`action` text NOT NULL,
	`target_id` text NOT NULL,
	`result` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "idempotency_records_action_check" CHECK("idempotency_records"."action" IN ('deployment_retry', 'incident_creation', 'release_rollback'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idempotency_records_scope_key_unique` ON `idempotency_records` (`user_id`,`action`,`target_id`,`idempotency_key`);--> statement-breakpoint
CREATE TABLE `incidents` (
	`id` text PRIMARY KEY NOT NULL,
	`environment` text NOT NULL,
	`deployment_id` text,
	`title` text NOT NULL,
	`severity` text NOT NULL,
	`status` text NOT NULL,
	`created_by_user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`deployment_id`) REFERENCES `deployments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "incidents_environment_check" CHECK("incidents"."environment" IN ('development', 'staging', 'production')),
	CONSTRAINT "incidents_severity_check" CHECK("incidents"."severity" IN ('low', 'medium', 'high', 'critical')),
	CONSTRAINT "incidents_status_check" CHECK("incidents"."status" IN ('open', 'resolved'))
);
--> statement-breakpoint
CREATE TABLE `releases` (
	`id` text PRIMARY KEY NOT NULL,
	`version` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `releases_version_unique` ON `releases` (`version`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`password_hash` text NOT NULL,
	`name` text NOT NULL,
	`scopes` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);