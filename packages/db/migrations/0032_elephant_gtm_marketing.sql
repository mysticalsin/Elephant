-- Elephant Wave 1: Deep Marketing & GTM Engine
-- Campaigns & Funnels (#8), ABM Microsite Factory (#1, #2), A/B & Bandit Experiments (#7),
-- OTP-Gated Proof Lead Magnets (#4), Embeddable Proof Widgets (#9), Competitive Battlecards (#10).
-- Down migration: packages/db/down/0032_elephant_gtm_marketing.sql
CREATE TABLE `gtm_campaigns` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`description` text NOT NULL DEFAULT '',
	`channel` text NOT NULL DEFAULT 'abm',
	`status` text NOT NULL DEFAULT 'active',
	`utm_source` text NOT NULL DEFAULT 'elephant',
	`utm_medium` text NOT NULL DEFAULT 'campaign',
	`utm_campaign` text NOT NULL DEFAULT '',
	`short_code` text NOT NULL,
	`target_url` text NOT NULL,
	`goal_conversions` integer NOT NULL DEFAULT 25,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `gtm_campaigns_channel_check` CHECK(`channel` IN ('abm', 'outbound', 'inbound', 'events', 'partner', 'social', 'paid')),
	CONSTRAINT `gtm_campaigns_status_check` CHECK(`status` IN ('draft', 'active', 'paused', 'archived')),
	CONSTRAINT `gtm_campaigns_goal_check` CHECK(`goal_conversions` >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_gtm_campaigns_slug` ON `gtm_campaigns` (`slug`);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_gtm_campaigns_short_code` ON `gtm_campaigns` (`short_code`);
--> statement-breakpoint
CREATE INDEX `idx_gtm_campaigns_status_updated` ON `gtm_campaigns` (`status`, `updated_at`);
--> statement-breakpoint
CREATE TABLE `gtm_campaign_events` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`event_type` text NOT NULL,
	`visitor_domain` text,
	`utm_content` text,
	`utm_term` text,
	`metadata_json` text NOT NULL DEFAULT '{}',
	`created_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `gtm_campaigns`(`id`) ON DELETE CASCADE,
	CONSTRAINT `gtm_campaign_events_type_check` CHECK(`event_type` IN ('click', 'impression', 'otp_verified', 'watched_50', 'download', 'conversion'))
);
--> statement-breakpoint
CREATE INDEX `idx_gtm_campaign_events_campaign_type` ON `gtm_campaign_events` (`campaign_id`, `event_type`, `created_at`);
--> statement-breakpoint
CREATE TABLE `gtm_abm_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text,
	`name` text NOT NULL,
	`customer` text NOT NULL DEFAULT 'mantu',
	`archetype` text NOT NULL DEFAULT 'cinematic-screening',
	`anonymized` integer NOT NULL DEFAULT 0,
	`total_accounts` integer NOT NULL DEFAULT 0,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `gtm_campaigns`(`id`) ON DELETE SET NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `gtm_abm_batches_customer_check` CHECK(`customer` IN ('amaris', 'mantu')),
	CONSTRAINT `gtm_abm_batches_anonymized_check` CHECK(`anonymized` IN (0, 1))
);
--> statement-breakpoint
CREATE INDEX `idx_gtm_abm_batches_created` ON `gtm_abm_batches` (`created_at`);
--> statement-breakpoint
CREATE TABLE `gtm_abm_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`batch_id` text NOT NULL,
	`landing_id` text NOT NULL,
	`company_name` text NOT NULL,
	`domain` text NOT NULL DEFAULT '',
	`industry` text NOT NULL DEFAULT '',
	`persona` text NOT NULL DEFAULT '',
	`pain_point` text NOT NULL DEFAULT '',
	`matched_video_ids_json` text NOT NULL DEFAULT '[]',
	`status` text NOT NULL DEFAULT 'published',
	`created_at` integer NOT NULL,
	FOREIGN KEY (`batch_id`) REFERENCES `gtm_abm_batches`(`id`) ON DELETE CASCADE,
	FOREIGN KEY (`landing_id`) REFERENCES `personalized_landings`(`id`) ON DELETE CASCADE,
	CONSTRAINT `gtm_abm_accounts_status_check` CHECK(`status` IN ('ready', 'published', 'archived'))
);
--> statement-breakpoint
CREATE INDEX `idx_gtm_abm_accounts_batch` ON `gtm_abm_accounts` (`batch_id`, `created_at`);
--> statement-breakpoint
CREATE INDEX `idx_gtm_abm_accounts_domain` ON `gtm_abm_accounts` (`domain`);
--> statement-breakpoint
CREATE TABLE `gtm_experiments` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`surface` text NOT NULL DEFAULT 'landing',
	`allocation_mode` text NOT NULL DEFAULT 'bandit_ucb1',
	`status` text NOT NULL DEFAULT 'running',
	`winner_variant_id` text,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `gtm_campaigns`(`id`) ON DELETE SET NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `gtm_experiments_surface_check` CHECK(`surface` IN ('landing', 'lead_magnet', 'battlecard', 'cta')),
	CONSTRAINT `gtm_experiments_mode_check` CHECK(`allocation_mode` IN ('ab_even', 'bandit_ucb1')),
	CONSTRAINT `gtm_experiments_status_check` CHECK(`status` IN ('draft', 'running', 'completed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_gtm_experiments_slug` ON `gtm_experiments` (`slug`);
--> statement-breakpoint
CREATE TABLE `gtm_experiment_variants` (
	`id` text PRIMARY KEY NOT NULL,
	`experiment_id` text NOT NULL,
	`variant_key` text NOT NULL,
	`label` text NOT NULL,
	`weight` integer NOT NULL DEFAULT 50,
	`config_json` text NOT NULL DEFAULT '{}',
	`impressions` integer NOT NULL DEFAULT 0,
	`conversions` integer NOT NULL DEFAULT 0,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`experiment_id`) REFERENCES `gtm_experiments`(`id`) ON DELETE CASCADE,
	CONSTRAINT `gtm_experiment_variants_counts_check` CHECK(`impressions` >= 0 AND `conversions` >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_gtm_experiment_variants_key` ON `gtm_experiment_variants` (`experiment_id`, `variant_key`);
--> statement-breakpoint
CREATE TABLE `gtm_lead_magnets` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`headline` text NOT NULL,
	`description` text NOT NULL DEFAULT '',
	`document_share_id` text,
	`video_id` text,
	`require_corporate_email` integer NOT NULL DEFAULT 1,
	`status` text NOT NULL DEFAULT 'published',
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `gtm_campaigns`(`id`) ON DELETE SET NULL,
	FOREIGN KEY (`document_share_id`) REFERENCES `document_shares`(`id`) ON DELETE SET NULL,
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON DELETE SET NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `gtm_lead_magnets_corp_check` CHECK(`require_corporate_email` IN (0, 1)),
	CONSTRAINT `gtm_lead_magnets_status_check` CHECK(`status` IN ('draft', 'published', 'archived'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_gtm_lead_magnets_slug` ON `gtm_lead_magnets` (`slug`);
--> statement-breakpoint
CREATE TABLE `gtm_lead_captures` (
	`id` text PRIMARY KEY NOT NULL,
	`lead_magnet_id` text NOT NULL,
	`email` text NOT NULL,
	`domain` text NOT NULL,
	`company` text NOT NULL DEFAULT '',
	`code_hash` text,
	`code_expires_at` integer,
	`verified_at` integer,
	`downloaded_at` integer,
	`utm_source` text,
	`utm_campaign` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`lead_magnet_id`) REFERENCES `gtm_lead_magnets`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_gtm_lead_captures_magnet_email` ON `gtm_lead_captures` (`lead_magnet_id`, `email`);
--> statement-breakpoint
CREATE INDEX `idx_gtm_lead_captures_magnet_created` ON `gtm_lead_captures` (`lead_magnet_id`, `created_at`);
--> statement-breakpoint
CREATE TABLE `gtm_widgets` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL DEFAULT 'proof_carousel',
	`theme` text NOT NULL DEFAULT 'auto',
	`accent_color` text NOT NULL DEFAULT '#6366f1',
	`video_ids_json` text NOT NULL DEFAULT '[]',
	`allowed_origins_json` text NOT NULL DEFAULT '[]',
	`impressions` integer NOT NULL DEFAULT 0,
	`clicks` integer NOT NULL DEFAULT 0,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `gtm_widgets_kind_check` CHECK(`kind` IN ('proof_carousel', 'chapter_spotlight', 'roi_calculator', 'case_study_badge')),
	CONSTRAINT `gtm_widgets_theme_check` CHECK(`theme` IN ('light', 'dark', 'auto'))
);
--> statement-breakpoint
CREATE INDEX `idx_gtm_widgets_updated` ON `gtm_widgets` (`updated_at`);
--> statement-breakpoint
CREATE TABLE `gtm_battlecards` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`competitor_name` text NOT NULL,
	`title` text NOT NULL,
	`summary` text NOT NULL DEFAULT '',
	`visibility` text NOT NULL DEFAULT 'public',
	`differentiators_json` text NOT NULL DEFAULT '[]',
	`objections_json` text NOT NULL DEFAULT '[]',
	`video_ids_json` text NOT NULL DEFAULT '[]',
	`fact_ids_json` text NOT NULL DEFAULT '[]',
	`views` integer NOT NULL DEFAULT 0,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `gtm_battlecards_visibility_check` CHECK(`visibility` IN ('internal', 'public'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_gtm_battlecards_slug` ON `gtm_battlecards` (`slug`);
--> statement-breakpoint
CREATE INDEX `idx_gtm_battlecards_updated` ON `gtm_battlecards` (`updated_at`);
