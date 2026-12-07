-- Elephant Wave 4: AI-Native Content Factory & Self-Updating Proof Graph (#5, #6, #26-#33)
-- Down migration: packages/db/down/0035_elephant_content_factory.sql
CREATE TABLE `video_clips` (
	`id` text PRIMARY KEY NOT NULL,
	`video_id` text,
	`title` text NOT NULL,
	`aspect_ratio` text NOT NULL DEFAULT '9:16',
	`start_ms` integer NOT NULL DEFAULT 0,
	`end_ms` integer NOT NULL DEFAULT 30000,
	`captions_vtt` text NOT NULL DEFAULT '',
	`captions_srt` text NOT NULL DEFAULT '',
	`hook_formula` text NOT NULL DEFAULT '',
	`linkedin_post` text NOT NULL DEFAULT '',
	`ad_copy` text NOT NULL DEFAULT '',
	`ffmpeg_crop` text NOT NULL DEFAULT '',
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON DELETE SET NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `video_clips_aspect_check` CHECK(`aspect_ratio` IN ('9:16', '1:1', '16:9'))
);
--> statement-breakpoint
CREATE TABLE `press_kits` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`customer_name` text NOT NULL,
	`industry` text NOT NULL DEFAULT '',
	`brief_markdown` text NOT NULL,
	`carousel_slides_json` text NOT NULL DEFAULT '[]',
	`cold_emails_json` text NOT NULL DEFAULT '[]',
	`battlecard_markdown` text NOT NULL DEFAULT '',
	`source_video_ids_json` text NOT NULL DEFAULT '[]',
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE TABLE `proof_claims` (
	`id` text PRIMARY KEY NOT NULL,
	`claim_text` text NOT NULL,
	`metric_key` text NOT NULL,
	`metric_value` text NOT NULL,
	`metric_unit` text NOT NULL DEFAULT '',
	`source_kind` text NOT NULL DEFAULT 'fact',
	`source_id` text NOT NULL DEFAULT '',
	`source_locator` text NOT NULL DEFAULT '',
	`status` text NOT NULL DEFAULT 'current',
	`superseded_by_id` text,
	`verified_at` integer,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `proof_claims_source_check` CHECK(`source_kind` IN ('video', 'fact', 'knowledge', 'call')),
	CONSTRAINT `proof_claims_status_check` CHECK(`status` IN ('current', 'stale', 'superseded'))
);
--> statement-breakpoint
CREATE INDEX `idx_proof_claims_metric` ON `proof_claims` (`metric_key`, `status`);
--> statement-breakpoint
CREATE TABLE `proof_links` (
	`id` text PRIMARY KEY NOT NULL,
	`claim_id` text NOT NULL,
	`target_kind` text NOT NULL,
	`target_id` text NOT NULL,
	`needs_refresh` integer NOT NULL DEFAULT 0,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`claim_id`) REFERENCES `proof_claims`(`id`) ON DELETE CASCADE,
	CONSTRAINT `proof_links_kind_check` CHECK(`target_kind` IN ('deal_room', 'landing', 'battlecard', 'press_kit', 'rfp_row')),
	CONSTRAINT `proof_links_refresh_check` CHECK(`needs_refresh` IN (0, 1))
);
--> statement-breakpoint
CREATE INDEX `idx_proof_links_claim` ON `proof_links` (`claim_id`, `needs_refresh`);
--> statement-breakpoint
CREATE TABLE `localized_assets` (
	`id` text PRIMARY KEY NOT NULL,
	`source_kind` text NOT NULL,
	`source_id` text NOT NULL,
	`locale` text NOT NULL,
	`translated_title` text NOT NULL,
	`translated_summary` text NOT NULL DEFAULT '',
	`captions_vtt` text NOT NULL DEFAULT '',
	`dubbing_manifest_json` text NOT NULL DEFAULT '{}',
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `localized_assets_kind_check` CHECK(`source_kind` IN ('video', 'deal_room', 'press_kit')),
	CONSTRAINT `localized_assets_locale_check` CHECK(`locale` IN ('en', 'fr', 'de', 'es', 'ja'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_localized_source_locale` ON `localized_assets` (`source_kind`, `source_id`, `locale`);
--> statement-breakpoint
CREATE TABLE `redaction_tracks` (
	`id` text PRIMARY KEY NOT NULL,
	`video_id` text,
	`title` text NOT NULL DEFAULT '',
	`status` text NOT NULL DEFAULT 'draft',
	`blur_boxes_json` text NOT NULL DEFAULT '[]',
	`audio_bleeps_json` text NOT NULL DEFAULT '[]',
	`ffmpeg_filter_graph` text NOT NULL DEFAULT '',
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON DELETE SET NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `redaction_tracks_status_check` CHECK(`status` IN ('draft', 'approved', 'applied'))
);
--> statement-breakpoint
CREATE TABLE `rfp_questionnaires` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`account_name` text NOT NULL,
	`framework` text NOT NULL DEFAULT 'rfp',
	`total_rows` integer NOT NULL DEFAULT 0,
	`answered_rows` integer NOT NULL DEFAULT 0,
	`red_team_json` text NOT NULL DEFAULT '{}',
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `rfp_questionnaires_fw_check` CHECK(`framework` IN ('bant', 'meddic', 'security', 'rfp'))
);
--> statement-breakpoint
CREATE TABLE `rfp_rows` (
	`id` text PRIMARY KEY NOT NULL,
	`questionnaire_id` text NOT NULL,
	`row_index` integer NOT NULL,
	`category` text NOT NULL DEFAULT 'General',
	`question` text NOT NULL,
	`answer` text NOT NULL DEFAULT '',
	`confidence` text NOT NULL DEFAULT 'low',
	`citations_json` text NOT NULL DEFAULT '[]',
	`needs_review` integer NOT NULL DEFAULT 1,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`questionnaire_id`) REFERENCES `rfp_questionnaires`(`id`) ON DELETE CASCADE,
	CONSTRAINT `rfp_rows_conf_check` CHECK(`confidence` IN ('high', 'medium', 'low')),
	CONSTRAINT `rfp_rows_review_check` CHECK(`needs_review` IN (0, 1))
);
--> statement-breakpoint
CREATE INDEX `idx_rfp_rows_q` ON `rfp_rows` (`questionnaire_id`, `row_index`);
--> statement-breakpoint
CREATE TABLE `call_ingest_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL DEFAULT 'manual',
	`title` text NOT NULL,
	`account_name` text NOT NULL DEFAULT '',
	`transcript_text` text NOT NULL,
	`quotes_json` text NOT NULL DEFAULT '[]',
	`objections_json` text NOT NULL DEFAULT '[]',
	`competitors_json` text NOT NULL DEFAULT '[]',
	`pain_points_json` text NOT NULL DEFAULT '[]',
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `call_ingest_provider_check` CHECK(`provider` IN ('gong', 'zoom', 'teams', 'meet', 'manual'))
);
--> statement-breakpoint
CREATE TABLE `knowledge_contradictions` (
	`id` text PRIMARY KEY NOT NULL,
	`metric_key` text NOT NULL,
	`claim_a_id` text NOT NULL,
	`claim_b_id` text NOT NULL,
	`summary` text NOT NULL,
	`severity` text NOT NULL DEFAULT 'medium',
	`status` text NOT NULL DEFAULT 'open',
	`resolved_by` text,
	`resolved_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`claim_a_id`) REFERENCES `proof_claims`(`id`) ON DELETE CASCADE,
	FOREIGN KEY (`claim_b_id`) REFERENCES `proof_claims`(`id`) ON DELETE CASCADE,
	FOREIGN KEY (`resolved_by`) REFERENCES `users`(`id`) ON DELETE SET NULL,
	CONSTRAINT `knowledge_contradictions_sev_check` CHECK(`severity` IN ('high', 'medium', 'low')),
	CONSTRAINT `knowledge_contradictions_status_check` CHECK(`status` IN ('open', 'resolved', 'dismissed'))
);
--> statement-breakpoint
CREATE INDEX `idx_contradictions_status` ON `knowledge_contradictions` (`status`, `created_at`);
--> statement-breakpoint
CREATE TABLE `story_reels` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`persona` text NOT NULL DEFAULT '',
	`intro_text` text NOT NULL DEFAULT '',
	`outro_text` text NOT NULL DEFAULT '',
	`segments_json` text NOT NULL DEFAULT '[]',
	`total_duration_ms` integer NOT NULL DEFAULT 0,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_story_reels_slug` ON `story_reels` (`slug`);
