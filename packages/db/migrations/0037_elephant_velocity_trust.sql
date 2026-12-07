-- Elephant Wave 6: Sales Velocity, Signed Release Hub, Live Trust Center & Mobile PWA (#41-#45)
-- Down migration: packages/db/down/0037_elephant_velocity_trust.sql
CREATE TABLE `pricing_quotes` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`room_id` text,
	`account_name` text NOT NULL,
	`currency` text NOT NULL DEFAULT 'USD',
	`line_items_json` text NOT NULL DEFAULT '[]',
	`discount_pct` real NOT NULL DEFAULT 0,
	`subtotal_usd` integer NOT NULL DEFAULT 0,
	`total_usd` integer NOT NULL DEFAULT 0,
	`margin_pct` real NOT NULL DEFAULT 80,
	`approval_status` text NOT NULL DEFAULT 'draft',
	`requires_approval` integer NOT NULL DEFAULT 0,
	`approved_by` text,
	`accepted_by_email` text,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`room_id`) REFERENCES `deal_rooms`(`id`) ON DELETE SET NULL,
	FOREIGN KEY (`approved_by`) REFERENCES `users`(`id`) ON DELETE SET NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `pricing_quotes_status_check` CHECK(`approval_status` IN ('draft', 'pending_approval', 'approved', 'rejected', 'accepted')),
	CONSTRAINT `pricing_quotes_req_check` CHECK(`requires_approval` IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_pricing_quotes_slug` ON `pricing_quotes` (`slug`);
--> statement-breakpoint
CREATE TABLE `release_channels` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`product_name` text NOT NULL,
	`description` text NOT NULL DEFAULT '',
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_release_channels_slug` ON `release_channels` (`slug`);
--> statement-breakpoint
CREATE TABLE `release_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`channel_id` text NOT NULL,
	`version` text NOT NULL,
	`os_target` text NOT NULL DEFAULT 'macos_arm64',
	`filename` text NOT NULL,
	`sha256` text NOT NULL,
	`signature_status` text NOT NULL DEFAULT 'verified',
	`size_bytes` integer NOT NULL DEFAULT 0,
	`changelog_md` text NOT NULL DEFAULT '',
	`document_id` text,
	`downloads_count` integer NOT NULL DEFAULT 0,
	`published_at` integer NOT NULL,
	FOREIGN KEY (`channel_id`) REFERENCES `release_channels`(`id`) ON DELETE CASCADE,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON DELETE SET NULL,
	CONSTRAINT `release_versions_os_check` CHECK(`os_target` IN ('macos_arm64', 'macos_x64', 'windows_x64', 'linux_x64', 'firmware')),
	CONSTRAINT `release_versions_sig_check` CHECK(`signature_status` IN ('verified', 'unsigned'))
);
--> statement-breakpoint
CREATE INDEX `idx_release_versions_channel` ON `release_versions` (`channel_id`, `published_at`);
--> statement-breakpoint
CREATE TABLE `trust_artifacts` (
	`id` text PRIMARY KEY NOT NULL,
	`category` text NOT NULL DEFAULT 'soc2',
	`title` text NOT NULL,
	`summary` text NOT NULL DEFAULT '',
	`status` text NOT NULL DEFAULT 'verified',
	`nda_required` integer NOT NULL DEFAULT 0,
	`document_id` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON DELETE SET NULL,
	CONSTRAINT `trust_artifacts_cat_check` CHECK(`category` IN ('soc2', 'iso27001', 'gdpr', 'pentest', 'architecture', 'dpa')),
	CONSTRAINT `trust_artifacts_status_check` CHECK(`status` IN ('verified', 'in_progress', 'audited')),
	CONSTRAINT `trust_artifacts_nda_check` CHECK(`nda_required` IN (0, 1))
);
--> statement-breakpoint
CREATE TABLE `trust_subprocessors` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`purpose` text NOT NULL,
	`region` text NOT NULL DEFAULT 'EU',
	`compliance_url` text NOT NULL DEFAULT '',
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `push_subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`endpoint` text NOT NULL,
	`p256dh` text NOT NULL DEFAULT '',
	`auth` text NOT NULL DEFAULT '',
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_push_sub_user_endpoint` ON `push_subscriptions` (`user_id`, `endpoint`);
