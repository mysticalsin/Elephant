-- Elephant Wave 5: Outbound, Viral PLG Loops, Partners & Events (#34-#40)
-- Down migration: packages/db/down/0036_elephant_growth_loops.sql
CREATE TABLE `outbound_sequences` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`trigger_signal` text NOT NULL DEFAULT 'abm_visit',
	`steps_json` text NOT NULL DEFAULT '[]',
	`status` text NOT NULL DEFAULT 'active',
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `outbound_seq_status_check` CHECK(`status` IN ('active', 'paused', 'archived'))
);
--> statement-breakpoint
CREATE TABLE `outbound_enrollments` (
	`id` text PRIMARY KEY NOT NULL,
	`sequence_id` text NOT NULL,
	`prospect_email` text NOT NULL,
	`account_name` text NOT NULL DEFAULT '',
	`current_step` integer NOT NULL DEFAULT 1,
	`status` text NOT NULL DEFAULT 'active',
	`deal_room_id` text,
	`enrolled_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`sequence_id`) REFERENCES `outbound_sequences`(`id`) ON DELETE CASCADE,
	FOREIGN KEY (`deal_room_id`) REFERENCES `deal_rooms`(`id`) ON DELETE SET NULL,
	CONSTRAINT `outbound_enr_status_check` CHECK(`status` IN ('active', 'paused_engaged', 'replied', 'unsubscribed', 'completed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_outbound_enrollment_seq_email` ON `outbound_enrollments` (`sequence_id`, `prospect_email`);
--> statement-breakpoint
CREATE TABLE `sandbox_previews` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`prospect_email` text NOT NULL DEFAULT '',
	`company_name` text NOT NULL,
	`source_url` text NOT NULL DEFAULT '',
	`generated_spec_json` text NOT NULL DEFAULT '{}',
	`views_count` integer NOT NULL DEFAULT 0,
	`converted_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_sandbox_previews_slug` ON `sandbox_previews` (`slug`);
--> statement-breakpoint
CREATE TABLE `partner_portals` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`partner_name` text NOT NULL,
	`logo_url` text NOT NULL DEFAULT '',
	`accent_color` text NOT NULL DEFAULT '#6366f1',
	`co_branded_headline` text NOT NULL,
	`welcome_note` text NOT NULL DEFAULT '',
	`allowed_video_ids_json` text NOT NULL DEFAULT '[]',
	`allowed_doc_ids_json` text NOT NULL DEFAULT '[]',
	`deals_registered` integer NOT NULL DEFAULT 0,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_partner_portals_slug` ON `partner_portals` (`slug`);
--> statement-breakpoint
CREATE TABLE `customer_advocates` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`company` text NOT NULL,
	`industry` text NOT NULL DEFAULT 'Enterprise',
	`title` text NOT NULL DEFAULT '',
	`quote_text` text NOT NULL DEFAULT '',
	`quote_status` text NOT NULL DEFAULT 'pending',
	`approval_token` text NOT NULL,
	`max_calls_per_quarter` integer NOT NULL DEFAULT 3,
	`calls_completed` integer NOT NULL DEFAULT 0,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `advocates_quote_status_check` CHECK(`quote_status` IN ('pending', 'approved', 'declined'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_customer_advocates_token` ON `customer_advocates` (`approval_token`);
--> statement-breakpoint
CREATE TABLE `event_booths` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`event_name` text NOT NULL,
	`booth_code` text NOT NULL DEFAULT '',
	`headline` text NOT NULL,
	`followup_room_id` text,
	`lead_magnet_id` text,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`followup_room_id`) REFERENCES `deal_rooms`(`id`) ON DELETE SET NULL,
	FOREIGN KEY (`lead_magnet_id`) REFERENCES `gtm_lead_magnets`(`id`) ON DELETE SET NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_event_booths_slug` ON `event_booths` (`slug`);
--> statement-breakpoint
CREATE TABLE `event_checkins` (
	`id` text PRIMARY KEY NOT NULL,
	`booth_id` text NOT NULL,
	`email` text NOT NULL,
	`name` text NOT NULL DEFAULT '',
	`company` text NOT NULL DEFAULT '',
	`topic_interest` text NOT NULL DEFAULT '',
	`created_at` integer NOT NULL,
	FOREIGN KEY (`booth_id`) REFERENCES `event_booths`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `idx_event_checkins_booth` ON `event_checkins` (`booth_id`, `created_at`);
--> statement-breakpoint
CREATE TABLE `booking_links` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`owner_name` text NOT NULL,
	`owner_email` text NOT NULL,
	`provider` text NOT NULL DEFAULT 'calcom',
	`booking_url` text NOT NULL,
	`segment_rules_json` text NOT NULL DEFAULT '{}',
	`round_robin_weight` integer NOT NULL DEFAULT 1,
	`bookings_count` integer NOT NULL DEFAULT 0,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `booking_links_provider_check` CHECK(`provider` IN ('calcom', 'calendly', 'google'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_booking_links_slug` ON `booking_links` (`slug`);
--> statement-breakpoint
CREATE TABLE `executive_briefs` (
	`id` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`room_id` text,
	`account_name` text NOT NULL,
	`champion_name` text NOT NULL DEFAULT '',
	`boss_title` text NOT NULL DEFAULT 'CFO / VP',
	`headline` text NOT NULL,
	`roi_summary` text NOT NULL DEFAULT '',
	`security_summary` text NOT NULL DEFAULT '',
	`timeline_summary` text NOT NULL DEFAULT '',
	`views_count` integer NOT NULL DEFAULT 0,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`room_id`) REFERENCES `deal_rooms`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_executive_briefs_token` ON `executive_briefs` (`token`);
