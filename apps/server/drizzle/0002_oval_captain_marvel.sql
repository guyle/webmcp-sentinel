PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_audit_events` (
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
	CONSTRAINT "audit_events_event_type_check" CHECK("__new_audit_events"."event_type" IN ('action_requested', 'validation_result', 'authorization_decision', 'policy_decision', 'approval_request_created', 'approval_granted', 'approval_denied', 'approval_expired', 'approval_consumed', 'write_attempted', 'write_succeeded', 'write_failed', 'read_succeeded', 'read_failed')),
	CONSTRAINT "audit_events_request_source_check" CHECK("__new_audit_events"."request_source" IN ('ui', 'webmcp', 'api')),
	CONSTRAINT "audit_events_risk_category_check" CHECK("__new_audit_events"."risk_category" IN ('read', 'write_low', 'write_high') OR "__new_audit_events"."risk_category" IS NULL),
	CONSTRAINT "audit_events_policy_decision_check" CHECK("__new_audit_events"."policy_decision" IN ('allow', 'deny') OR "__new_audit_events"."policy_decision" IS NULL),
	CONSTRAINT "audit_events_outcome_check" CHECK("__new_audit_events"."outcome" IN ('success', 'failure') OR "__new_audit_events"."outcome" IS NULL),
	CONSTRAINT "audit_events_safe_error_code_check" CHECK("__new_audit_events"."safe_error_code" IN ('UNAUTHENTICATED', 'CSRF_VALIDATION_FAILED', 'VALIDATION_ERROR', 'INSUFFICIENT_SCOPE', 'ACTION_NOT_ALLOWED', 'INVALID_STATE_TRANSITION', 'NOT_FOUND', 'APPROVAL_REQUEST_EXPIRED', 'APPROVAL_REQUEST_NOT_PENDING', 'APPROVAL_REASON_REQUIRED', 'GRANT_INVALID', 'GRANT_EXPIRED', 'GRANT_ALREADY_CONSUMED', 'GRANT_USER_MISMATCH', 'GRANT_BINDING_MISMATCH', 'IDEMPOTENCY_KEY_REPLAY_REJECTED', 'INTERNAL_ERROR') OR "__new_audit_events"."safe_error_code" IS NULL)
);
--> statement-breakpoint
INSERT INTO `__new_audit_events`("id", "correlation_id", "event_type", "occurred_at", "actor_id", "request_source", "action", "risk_category", "target_resource_ids", "parameter_hash", "policy_decision", "approval_request_id", "approval_grant_id", "outcome", "safe_error_code") SELECT "id", "correlation_id", "event_type", "occurred_at", "actor_id", "request_source", "action", "risk_category", "target_resource_ids", "parameter_hash", "policy_decision", "approval_request_id", "approval_grant_id", "outcome", "safe_error_code" FROM `audit_events`;--> statement-breakpoint
DROP TABLE `audit_events`;--> statement-breakpoint
ALTER TABLE `__new_audit_events` RENAME TO `audit_events`;--> statement-breakpoint
PRAGMA foreign_keys=ON;