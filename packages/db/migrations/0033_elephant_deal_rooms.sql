-- Elephant Wave 2: Unified Digital Deal Rooms (#11-#18)
-- Unified Deal Room (#11), Mutual Action Plan (#12), Ask This Room Concierge (#13),
-- Async Rep Video Intro (#14), Live Co-Browsing Sync (#15), Persisted ROI + CFO Export (#16),
-- Inline Document Preview + Annotations + Dwell (#17), Clickwrap NDA Gate (#18).
-- Down migration: packages/db/down/0033_elephant_deal_rooms.sql
CREATE TABLE `deal_rooms` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`token_hash` text NOT NULL,
	`token_enc` text NOT NULL,
	`title` text NOT NULL,
	`account_name` text NOT NULL,
	`account_domain` text NOT NULL DEFAULT '',
	`welcome_message` text NOT NULL DEFAULT '',
	`access_mode` text NOT NULL DEFAULT 'public',
	`require_nda` integer NOT NULL DEFAULT 0,
	`nda_title` text NOT NULL DEFAULT 'Mutual Confidentiality & Evaluation Agreement',
	`nda_body` text NOT NULL DEFAULT '',
	`nda_version` text NOT NULL DEFAULT 'v1.0',
	`landing_id` text,
	`bid_id` text,
	`share_id` text,
	`document_share_id` text,
	`intro_video_key` text,
	`intro_video_mime` text,
	`intro_caption` text NOT NULL DEFAULT '',
	`expires_at` integer,
	`revoked_at` integer,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`landing_id`) REFERENCES `personalized_landings`(`id`) ON DELETE SET NULL,
	FOREIGN KEY (`bid_id`) REFERENCES `bids`(`id`) ON DELETE SET NULL,
	FOREIGN KEY (`share_id`) REFERENCES `shares`(`id`) ON DELETE SET NULL,
	FOREIGN KEY (`document_share_id`) REFERENCES `document_shares`(`id`) ON DELETE SET NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `deal_rooms_access_check` CHECK(`access_mode` IN ('public', 'email')),
	CONSTRAINT `deal_rooms_nda_check` CHECK(`require_nda` IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_deal_rooms_slug` ON `deal_rooms` (`slug`);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_deal_rooms_token_hash` ON `deal_rooms` (`token_hash`);
--> statement-breakpoint
CREATE INDEX `idx_deal_rooms_owner_updated` ON `deal_rooms` (`created_by`, `updated_at`);
--> statement-breakpoint
CREATE TABLE `deal_room_milestones` (
	`id` text PRIMARY KEY NOT NULL,
	`room_id` text NOT NULL,
	`title` text NOT NULL,
	`owner_side` text NOT NULL DEFAULT 'joint',
	`owner_name` text NOT NULL DEFAULT '',
	`due_date` text,
	`status` text NOT NULL DEFAULT 'todo',
	`linked_artifact_url` text,
	`position` integer NOT NULL DEFAULT 0,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`room_id`) REFERENCES `deal_rooms`(`id`) ON DELETE CASCADE,
	CONSTRAINT `deal_room_milestones_side_check` CHECK(`owner_side` IN ('seller', 'buyer', 'joint')),
	CONSTRAINT `deal_room_milestones_status_check` CHECK(`status` IN ('todo', 'in_progress', 'blocked', 'done'))
);
--> statement-breakpoint
CREATE INDEX `idx_deal_room_milestones_room_pos` ON `deal_room_milestones` (`room_id`, `position`);
--> statement-breakpoint
CREATE TABLE `deal_room_agreements` (
	`id` text PRIMARY KEY NOT NULL,
	`room_id` text NOT NULL,
	`signer_email` text NOT NULL,
	`signer_name` text NOT NULL,
	`nda_version` text NOT NULL,
	`ip_prefix` text,
	`accepted_at` integer NOT NULL,
	FOREIGN KEY (`room_id`) REFERENCES `deal_rooms`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_deal_room_agreements_signer` ON `deal_room_agreements` (`room_id`, `signer_email`, `nda_version`);
--> statement-breakpoint
CREATE TABLE `deal_room_roi_scenarios` (
	`id` text PRIMARY KEY NOT NULL,
	`room_id` text NOT NULL,
	`author_email` text NOT NULL DEFAULT '',
	`name` text NOT NULL,
	`inputs_json` text NOT NULL DEFAULT '{}',
	`outputs_json` text NOT NULL DEFAULT '{}',
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`room_id`) REFERENCES `deal_rooms`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `idx_deal_room_roi_room` ON `deal_room_roi_scenarios` (`room_id`, `updated_at`);
--> statement-breakpoint
CREATE TABLE `deal_room_annotations` (
	`id` text PRIMARY KEY NOT NULL,
	`room_id` text NOT NULL,
	`target_kind` text NOT NULL,
	`target_id` text NOT NULL DEFAULT '',
	`anchor_label` text NOT NULL DEFAULT '',
	`author_email` text NOT NULL DEFAULT '',
	`author_name` text NOT NULL,
	`body` text NOT NULL,
	`resolved` integer NOT NULL DEFAULT 0,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`room_id`) REFERENCES `deal_rooms`(`id`) ON DELETE CASCADE,
	CONSTRAINT `deal_room_annotations_kind_check` CHECK(`target_kind` IN ('video', 'document', 'slide', 'milestone')),
	CONSTRAINT `deal_room_annotations_resolved_check` CHECK(`resolved` IN (0, 1))
);
--> statement-breakpoint
CREATE INDEX `idx_deal_room_annotations_room` ON `deal_room_annotations` (`room_id`, `created_at`);
--> statement-breakpoint
CREATE TABLE `deal_room_dwell_events` (
	`id` text PRIMARY KEY NOT NULL,
	`room_id` text NOT NULL,
	`viewer_email` text NOT NULL DEFAULT '',
	`document_id` text NOT NULL,
	`page_number` integer NOT NULL DEFAULT 1,
	`dwell_ms` integer NOT NULL DEFAULT 0,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`room_id`) REFERENCES `deal_rooms`(`id`) ON DELETE CASCADE,
	CONSTRAINT `deal_room_dwell_bounds_check` CHECK(`page_number` >= 1 AND `dwell_ms` >= 0)
);
--> statement-breakpoint
CREATE INDEX `idx_deal_room_dwell_room_doc` ON `deal_room_dwell_events` (`room_id`, `document_id`, `page_number`);
--> statement-breakpoint
CREATE TABLE `deal_room_sync_state` (
	`room_id` text PRIMARY KEY NOT NULL,
	`host_email` text NOT NULL DEFAULT '',
	`active_tab` text NOT NULL DEFAULT 'overview',
	`active_video_id` text,
	`video_time_sec` integer NOT NULL DEFAULT 0,
	`video_playing` integer NOT NULL DEFAULT 0,
	`active_doc_id` text,
	`active_doc_page` integer NOT NULL DEFAULT 1,
	`active_roi_scenario_id` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`room_id`) REFERENCES `deal_rooms`(`id`) ON DELETE CASCADE,
	CONSTRAINT `deal_room_sync_playing_check` CHECK(`video_playing` IN (0, 1))
);
--> statement-breakpoint
CREATE TABLE `deal_room_concierge_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`room_id` text NOT NULL,
	`viewer_email` text NOT NULL DEFAULT '',
	`question` text NOT NULL,
	`answer` text NOT NULL,
	`citations_json` text NOT NULL DEFAULT '[]',
	`created_at` integer NOT NULL,
	FOREIGN KEY (`room_id`) REFERENCES `deal_rooms`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `idx_deal_room_concierge_room` ON `deal_room_concierge_logs` (`room_id`, `created_at`);
