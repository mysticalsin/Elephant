-- Elephant Wave 7: Platform Moat, Ecosystem & Scale Architecture (#46-#50)
-- Multi-Tenant SaaS + Custom White-Label Domains (#46), Bidirectional MCP & Signed Webhook Bus (#47),
-- Malware/YARA/Provenance Scans (#48), Usage Billing/Quotas & Lifecycle Policies (#49),
-- Collaborative Block Studio, Comments, Versions & Template Marketplace (#50).
-- Down migration: packages/db/down/0038_elephant_platform_moat.sql
CREATE TABLE `tenants` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`plan` text NOT NULL DEFAULT 'growth',
	`status` text NOT NULL DEFAULT 'active',
	`primary_domain` text NOT NULL DEFAULT '',
	`brand_kit_json` text NOT NULL DEFAULT '{}',
	`pdp_rules_json` text NOT NULL DEFAULT '[]',
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `tenants_plan_check` CHECK(`plan` IN ('free', 'growth', 'enterprise')),
	CONSTRAINT `tenants_status_check` CHECK(`status` IN ('active', 'suspended'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_tenants_slug` ON `tenants` (`slug`);
--> statement-breakpoint
CREATE TABLE `tenant_domains` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`hostname` text NOT NULL,
	`verification_token` text NOT NULL,
	`dns_status` text NOT NULL DEFAULT 'pending',
	`dkim_record` text NOT NULL DEFAULT '',
	`spf_record` text NOT NULL DEFAULT '',
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE CASCADE,
	CONSTRAINT `tenant_domains_status_check` CHECK(`dns_status` IN ('pending', 'verified', 'active'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_tenant_domains_hostname` ON `tenant_domains` (`hostname`);
--> statement-breakpoint
CREATE TABLE `platform_webhooks` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`target_url` text NOT NULL,
	`secret_hex` text NOT NULL,
	`events_json` text NOT NULL DEFAULT '[]',
	`enabled` integer NOT NULL DEFAULT 1,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `platform_webhooks_en_check` CHECK(`enabled` IN (0, 1))
);
--> statement-breakpoint
CREATE TABLE `webhook_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`webhook_id` text NOT NULL,
	`event_type` text NOT NULL,
	`payload_json` text NOT NULL DEFAULT '{}',
	`signature_header` text NOT NULL DEFAULT '',
	`attempt_count` integer NOT NULL DEFAULT 1,
	`status` text NOT NULL DEFAULT 'delivered',
	`response_status` integer NOT NULL DEFAULT 200,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`webhook_id`) REFERENCES `platform_webhooks`(`id`) ON DELETE CASCADE,
	CONSTRAINT `webhook_deliv_status_check` CHECK(`status` IN ('delivered', 'retrying', 'dead_letter'))
);
--> statement-breakpoint
CREATE INDEX `idx_webhook_deliveries_hook` ON `webhook_deliveries` (`webhook_id`, `created_at`);
--> statement-breakpoint
CREATE TABLE `file_scans` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text,
	`filename` text NOT NULL,
	`sha256` text NOT NULL,
	`size_bytes` integer NOT NULL DEFAULT 0,
	`verdict` text NOT NULL DEFAULT 'clean',
	`yara_matches_json` text NOT NULL DEFAULT '[]',
	`code_signature` text NOT NULL DEFAULT 'unknown',
	`scanner_engine` text NOT NULL DEFAULT 'elephant-yara-v1',
	`scanned_at` integer NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON DELETE SET NULL,
	CONSTRAINT `file_scans_verdict_check` CHECK(`verdict` IN ('clean', 'suspicious', 'quarantined'))
);
--> statement-breakpoint
CREATE INDEX `idx_file_scans_doc` ON `file_scans` (`document_id`, `scanned_at`);
--> statement-breakpoint
CREATE TABLE `tenant_plans` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`tier` text NOT NULL DEFAULT 'growth',
	`seat_limit` integer NOT NULL DEFAULT 25,
	`storage_gb_limit` integer NOT NULL DEFAULT 250,
	`rooms_limit` integer NOT NULL DEFAULT 100,
	`stripe_customer_id` text NOT NULL DEFAULT '',
	`stripe_status` text NOT NULL DEFAULT 'active',
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE CASCADE,
	CONSTRAINT `tenant_plans_tier_check` CHECK(`tier` IN ('free', 'growth', 'enterprise'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_tenant_plans_tenant` ON `tenant_plans` (`tenant_id`);
--> statement-breakpoint
CREATE TABLE `lifecycle_policies` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`target_kind` text NOT NULL DEFAULT 'documents',
	`archive_after_days` integer NOT NULL DEFAULT 90,
	`delete_after_days` integer NOT NULL DEFAULT 365,
	`enabled` integer NOT NULL DEFAULT 1,
	`last_run_at` integer,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `lifecycle_kind_check` CHECK(`target_kind` IN ('documents', 'deal_rooms', 'videos')),
	CONSTRAINT `lifecycle_en_check` CHECK(`enabled` IN (0, 1))
);
--> statement-breakpoint
CREATE TABLE `studio_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`category` text NOT NULL DEFAULT 'enterprise_rfp',
	`description` text NOT NULL DEFAULT '',
	`blocks_json` text NOT NULL DEFAULT '[]',
	`installs_count` integer NOT NULL DEFAULT 0,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `studio_tpl_cat_check` CHECK(`category` IN ('enterprise_rfp', 'saas_trial', 'executive_qbr', 'abm_microsite'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_studio_templates_slug` ON `studio_templates` (`slug`);
--> statement-breakpoint
CREATE TABLE `studio_comments` (
	`id` text PRIMARY KEY NOT NULL,
	`target_kind` text NOT NULL DEFAULT 'deal_room',
	`target_id` text NOT NULL,
	`block_id` text NOT NULL DEFAULT 'hero',
	`author_email` text NOT NULL,
	`body` text NOT NULL,
	`resolved` integer NOT NULL DEFAULT 0,
	`created_at` integer NOT NULL,
	CONSTRAINT `studio_comments_res_check` CHECK(`resolved` IN (0, 1))
);
--> statement-breakpoint
CREATE INDEX `idx_studio_comments_target` ON `studio_comments` (`target_kind`, `target_id`, `created_at`);
--> statement-breakpoint
CREATE TABLE `studio_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`target_kind` text NOT NULL DEFAULT 'deal_room',
	`target_id` text NOT NULL,
	`version_number` integer NOT NULL DEFAULT 1,
	`snapshot_json` text NOT NULL DEFAULT '{}',
	`summary` text NOT NULL DEFAULT '',
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_studio_versions_target` ON `studio_versions` (`target_kind`, `target_id`, `version_number`);
