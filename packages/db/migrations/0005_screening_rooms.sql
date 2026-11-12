-- Screening rooms: per-story rights and freshness, an optional per-link domain lock, private buyer questions and
-- versioned consent receipts. Additive: existing screenings keep working (no lock, no rights record = unreviewed).
ALTER TABLE `shares` ADD `domain_lock` text;
--> statement-breakpoint
CREATE TABLE `video_rights` (
	`video_id` text PRIMARY KEY NOT NULL,
	`status` text DEFAULT 'unreviewed' NOT NULL,
	`audience` text,
	`channels` text DEFAULT '[]' NOT NULL,
	`evidence_source` text,
	`evidence_date` integer,
	`caveats` text,
	`approved_version_id` text,
	`review_due_at` integer,
	`expires_at` integer,
	`owner_role` text,
	`updated_at` integer NOT NULL,
	`updated_by` text,
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`approved_version_id`) REFERENCES `video_versions`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `share_questions` (
	`id` text PRIMARY KEY NOT NULL,
	`share_id` text NOT NULL,
	`viewer_id` text NOT NULL,
	`video_id` text,
	`body` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`answer` text,
	`answered_by` text,
	`answered_at` integer,
	`resolved_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`share_id`) REFERENCES `shares`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`viewer_id`) REFERENCES `viewers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`answered_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_share_questions_share_id_created_at` ON `share_questions` (`share_id`,`created_at`);
--> statement-breakpoint
CREATE INDEX `idx_share_questions_viewer_id` ON `share_questions` (`viewer_id`);
--> statement-breakpoint
CREATE TABLE `viewer_consents` (
	`id` text PRIMARY KEY NOT NULL,
	`viewer_id` text NOT NULL,
	`analytics` integer NOT NULL,
	`policy_version` text NOT NULL,
	`decided_at` integer NOT NULL,
	FOREIGN KEY (`viewer_id`) REFERENCES `viewers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_viewer_consents_viewer_id_decided_at` ON `viewer_consents` (`viewer_id`,`decided_at`);
