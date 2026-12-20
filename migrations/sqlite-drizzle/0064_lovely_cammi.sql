CREATE TABLE `batch_provider` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`name` text NOT NULL,
	`api_keys` text DEFAULT '[]' NOT NULL,
	`settings` text DEFAULT '{}' NOT NULL,
	`is_enabled` integer DEFAULT false NOT NULL,
	`is_builtin` integer DEFAULT false NOT NULL,
	`order_key` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "batch_provider_type_check" CHECK("batch_provider"."type" IN ('openai', 'custom')),
	CONSTRAINT "batch_provider_name_nonempty_check" CHECK(length(trim("batch_provider"."name")) > 0),
	CONSTRAINT "batch_provider_settings_base_url_check" CHECK(json_valid("batch_provider"."settings") AND length(trim(json_extract("batch_provider"."settings", '$.baseUrl'))) > 0)
);
--> statement-breakpoint
CREATE INDEX `batch_provider_enabled_idx` ON `batch_provider` (`is_enabled`);--> statement-breakpoint
CREATE INDEX `batch_provider_order_key_idx` ON `batch_provider` (`order_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `batch_provider_name_uq` ON `batch_provider` (lower("name"));