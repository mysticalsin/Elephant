-- Elephant Wave 3: Buyer Intent, Signal Intelligence & RevOps Attribution (#19-#25)
-- Buying Committee & Deal Heat (#19, #20), Instant Signal Alerts (#21), Bi-Directional CRM Sync (#22),
-- Content-to-Revenue Attribution (#23), Heatmaps (#24), Smart Link Renewal (#25).
-- Down migration: packages/db/down/0034_elephant_intent_revops.sql
CREATE TABLE `crm_connections` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`name` text NOT NULL,
	`instance_url` text NOT NULL DEFAULT '',
	`status` text NOT NULL DEFAULT 'connected',
	`auto_create_room_stages_json` text NOT NULL DEFAULT '["Discovery","Proposal"]',
	`field_mappings_json` text NOT NULL DEFAULT '{}',
	`last_synced_at` integer,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `crm_connections_provider_check` CHECK(`provider` IN ('salesforce', 'hubspot', 'attio', 'pipedrive', 'twenty')),
	CONSTRAINT `crm_connections_status_check` CHECK(`status` IN ('connected', 'paused', 'error'))
);
--> statement-breakpoint
CREATE TABLE `crm_sync_records` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`direction` text NOT NULL DEFAULT 'bidirectional',
	`external_deal_id` text NOT NULL,
	`account_name` text NOT NULL,
	`account_domain` text NOT NULL DEFAULT '',
	`stage` text NOT NULL DEFAULT 'Discovery',
	`amount_usd` integer NOT NULL DEFAULT 0,
	`deal_room_id` text,
	`heat_score` integer NOT NULL DEFAULT 0,
	`last_pushed_at` integer NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `crm_connections`(`id`) ON DELETE CASCADE,
	FOREIGN KEY (`deal_room_id`) REFERENCES `deal_rooms`(`id`) ON DELETE SET NULL,
	CONSTRAINT `crm_sync_records_dir_check` CHECK(`direction` IN ('inbound', 'outbound', 'bidirectional'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_crm_sync_conn_external` ON `crm_sync_records` (`connection_id`, `external_deal_id`);
--> statement-breakpoint
CREATE TABLE `gtm_alert_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`channel` text NOT NULL,
	`destination` text NOT NULL,
	`trigger_kind` text NOT NULL,
	`min_heat_score` integer NOT NULL DEFAULT 60,
	`enabled` integer NOT NULL DEFAULT 1,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `gtm_alert_rules_channel_check` CHECK(`channel` IN ('slack', 'teams', 'email', 'webhook')),
	CONSTRAINT `gtm_alert_rules_trigger_check` CHECK(`trigger_kind` IN ('buying_committee_spike', 'deal_heat_threshold', 'nda_signed', 'installer_download', 'cfo_brief_export', 'access_renewal')),
	CONSTRAINT `gtm_alert_rules_enabled_check` CHECK(`enabled` IN (0, 1))
);
--> statement-breakpoint
CREATE TABLE `gtm_signal_events` (
	`id` text PRIMARY KEY NOT NULL,
	`rule_id` text,
	`account_domain` text NOT NULL,
	`signal_kind` text NOT NULL,
	`summary` text NOT NULL,
	`heat_score` integer NOT NULL DEFAULT 0,
	`payload_json` text NOT NULL DEFAULT '{}',
	`dispatched_at` integer NOT NULL,
	FOREIGN KEY (`rule_id`) REFERENCES `gtm_alert_rules`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `idx_gtm_signal_events_domain` ON `gtm_signal_events` (`account_domain`, `dispatched_at`);
--> statement-breakpoint
CREATE TABLE `deal_outcomes` (
	`id` text PRIMARY KEY NOT NULL,
	`account_name` text NOT NULL,
	`account_domain` text NOT NULL DEFAULT '',
	`status` text NOT NULL DEFAULT 'open',
	`amount_usd` integer NOT NULL DEFAULT 0,
	`cycle_days` integer NOT NULL DEFAULT 30,
	`video_ids_json` text NOT NULL DEFAULT '[]',
	`document_ids_json` text NOT NULL DEFAULT '[]',
	`deal_room_id` text,
	`landing_id` text,
	`closed_at` integer,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`deal_room_id`) REFERENCES `deal_rooms`(`id`) ON DELETE SET NULL,
	FOREIGN KEY (`landing_id`) REFERENCES `personalized_landings`(`id`) ON DELETE SET NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `deal_outcomes_status_check` CHECK(`status` IN ('open', 'won', 'lost'))
);
--> statement-breakpoint
CREATE INDEX `idx_deal_outcomes_status` ON `deal_outcomes` (`status`, `created_at`);
--> statement-breakpoint
CREATE TABLE `access_renewal_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`target_kind` text NOT NULL,
	`target_id` text NOT NULL,
	`requester_email` text NOT NULL,
	`requester_name` text NOT NULL DEFAULT '',
	`note` text NOT NULL DEFAULT '',
	`status` text NOT NULL DEFAULT 'pending',
	`extended_days` integer,
	`reviewed_by` text,
	`reviewed_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`reviewed_by`) REFERENCES `users`(`id`) ON DELETE SET NULL,
	CONSTRAINT `access_renewal_kind_check` CHECK(`target_kind` IN ('screening', 'document', 'deal_room')),
	CONSTRAINT `access_renewal_status_check` CHECK(`status` IN ('pending', 'approved', 'denied'))
);
--> statement-breakpoint
CREATE INDEX `idx_access_renewal_status` ON `access_renewal_requests` (`status`, `created_at`);
