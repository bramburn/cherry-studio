CREATE TABLE `batch_request_file` (
	`id` text PRIMARY KEY NOT NULL,
	`request_id` text NOT NULL,
	`file_entry_id` text NOT NULL,
	`role` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`request_id`) REFERENCES `batch_request`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`file_entry_id`) REFERENCES `file_entry`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "batch_request_file_role_check" CHECK("batch_request_file"."role" IN ('input', 'output', 'error'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `batch_request_file_request_entry_role_idx` ON `batch_request_file` (`request_id`,`file_entry_id`,`role`);--> statement-breakpoint
CREATE INDEX `batch_request_file_request_idx` ON `batch_request_file` (`request_id`);--> statement-breakpoint
CREATE INDEX `batch_request_file_entry_idx` ON `batch_request_file` (`file_entry_id`);--> statement-breakpoint
CREATE TABLE `batch_request` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`user_message_id` text NOT NULL,
	`assistant_message_id` text,
	`batch_provider_id` text NOT NULL,
	`transport` text DEFAULT 'openai' NOT NULL,
	`remote_batch_id` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`remote_status` text,
	`endpoint` text NOT NULL,
	`completion_window` text DEFAULT '24h' NOT NULL,
	`poll_interval_ms` integer DEFAULT 60000 NOT NULL,
	`next_poll_at` integer,
	`last_polled_at` integer,
	`poll_attempts` integer DEFAULT 0 NOT NULL,
	`input_file_id` text,
	`output_file_id` text,
	`error_file_id` text,
	`request_counts` text,
	`usage` text,
	`error` text,
	`idempotency_key` text,
	`metadata` text DEFAULT '{}' NOT NULL,
	`submitted_at` integer,
	`completed_at` integer,
	`expires_at` integer,
	`cancel_requested` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `batch_session`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_message_id`) REFERENCES `batch_session_message`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assistant_message_id`) REFERENCES `batch_session_message`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`batch_provider_id`) REFERENCES `batch_provider`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "batch_request_status_check" CHECK("batch_request"."status" IN ('draft', 'uploading', 'submitting', 'validating', 'in_progress', 'finalizing', 'downloading', 'completed', 'failed', 'expired', 'cancelling', 'cancelled')),
	CONSTRAINT "batch_request_terminal_next_poll_check" CHECK(("batch_request"."status" IN ('completed', 'failed', 'expired', 'cancelled') AND "batch_request"."next_poll_at" IS NULL) OR ("batch_request"."status" NOT IN ('completed', 'failed', 'expired', 'cancelled'))),
	CONSTRAINT "batch_request_remote_id_check" CHECK("batch_request"."remote_batch_id" IS NOT NULL OR "batch_request"."status" IN ('draft', 'uploading', 'submitting', 'failed')),
	CONSTRAINT "batch_request_poll_interval_check" CHECK("batch_request"."poll_interval_ms" >= 15000),
	CONSTRAINT "batch_request_request_counts_nonneg_check" CHECK("batch_request"."request_counts" IS NULL OR (json_valid("batch_request"."request_counts") AND COALESCE(json_extract("batch_request"."request_counts", '$.total'), 0) >= 0 AND COALESCE(json_extract("batch_request"."request_counts", '$.completed'), 0) >= 0 AND COALESCE(json_extract("batch_request"."request_counts", '$.failed'), 0) >= 0))
);
--> statement-breakpoint
CREATE INDEX `batch_request_session_idx` ON `batch_request` (`session_id`);--> statement-breakpoint
CREATE INDEX `batch_request_provider_idx` ON `batch_request` (`batch_provider_id`);--> statement-breakpoint
CREATE INDEX `batch_request_user_message_idx` ON `batch_request` (`user_message_id`);--> statement-breakpoint
CREATE INDEX `batch_request_assistant_message_idx` ON `batch_request` (`assistant_message_id`);--> statement-breakpoint
CREATE INDEX `batch_request_status_next_poll_idx` ON `batch_request` (`status`,`next_poll_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `batch_request_idempotency_uq` ON `batch_request` (`idempotency_key`) WHERE "batch_request"."idempotency_key" IS NOT NULL AND "batch_request"."status" NOT IN ('completed', 'failed', 'expired', 'cancelled');--> statement-breakpoint
CREATE TABLE `batch_session_message_file_ref` (
	`id` text PRIMARY KEY NOT NULL,
	`file_entry_id` text NOT NULL,
	`source_id` text NOT NULL,
	`role` text DEFAULT 'attachment' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`file_entry_id`) REFERENCES `file_entry`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_id`) REFERENCES `batch_session_message`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "bsmfr_role_check" CHECK("batch_session_message_file_ref"."role" IN ('attachment'))
);
--> statement-breakpoint
CREATE INDEX `bsmfr_entry_id_idx` ON `batch_session_message_file_ref` (`file_entry_id`);--> statement-breakpoint
CREATE INDEX `bsmfr_source_id_idx` ON `batch_session_message_file_ref` (`source_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `bsmfr_unique_idx` ON `batch_session_message_file_ref` (`file_entry_id`,`source_id`,`role`);--> statement-breakpoint
CREATE TABLE `batch_session_message` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`turn_index` integer NOT NULL,
	`role` text NOT NULL,
	`data` text NOT NULL,
	`searchable_text` text DEFAULT '' NOT NULL,
	`status` text NOT NULL,
	`request_id` text,
	`model_id` text,
	`model_label` text,
	`stats` text,
	`compaction_summary` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `batch_session`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`request_id`) REFERENCES `batch_request`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`model_id`) REFERENCES `user_model`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "batch_session_message_role_check" CHECK("batch_session_message"."role" IN ('user', 'assistant', 'system')),
	CONSTRAINT "batch_session_message_status_check" CHECK("batch_session_message"."status" IN ('pending', 'success', 'error', 'paused')),
	CONSTRAINT "batch_session_message_turn_role_check" CHECK("batch_session_message"."role" = 'system' OR "batch_session_message"."turn_index" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `batch_session_message_session_turn_idx` ON `batch_session_message` (`session_id`,`turn_index`);--> statement-breakpoint
CREATE INDEX `batch_session_message_session_created_id_idx` ON `batch_session_message` (`session_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `batch_session_message_request_idx` ON `batch_session_message` (`request_id`);--> statement-breakpoint
CREATE INDEX `batch_session_message_model_idx` ON `batch_session_message` (`model_id`);--> statement-breakpoint
CREATE INDEX `batch_session_message_status_idx` ON `batch_session_message` (`status`);--> statement-breakpoint
CREATE TABLE `batch_session` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`is_name_manually_edited` integer DEFAULT false NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`batch_provider_id` text NOT NULL,
	`model` text,
	`model_id` text,
	`endpoint` text NOT NULL,
	`settings` text DEFAULT '{}' NOT NULL,
	`compaction` text DEFAULT '{}' NOT NULL,
	`order_key` text NOT NULL,
	`last_activity_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`batch_provider_id`) REFERENCES `batch_provider`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`model`) REFERENCES `user_model`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "batch_session_name_nonempty_check" CHECK(length(trim("batch_session"."name")) > 0),
	CONSTRAINT "batch_session_endpoint_check" CHECK(length(trim("batch_session"."endpoint")) > 0 AND "batch_session"."endpoint" LIKE '/%'),
	CONSTRAINT "batch_session_model_nonempty_check" CHECK("batch_session"."model_id" IS NULL OR length(trim("batch_session"."model_id")) > 0)
);
--> statement-breakpoint
CREATE INDEX `batch_session_order_key_idx` ON `batch_session` (`order_key`);--> statement-breakpoint
CREATE INDEX `batch_session_provider_idx` ON `batch_session` (`batch_provider_id`);--> statement-breakpoint
CREATE INDEX `batch_session_model_idx` ON `batch_session` (`model`);--> statement-breakpoint
CREATE INDEX `batch_session_last_activity_at_id_idx` ON `batch_session` ("last_activity_at" desc,"id" asc);