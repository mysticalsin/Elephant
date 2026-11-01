CREATE TABLE `allowed_domains` (
	`domain` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text
);
--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_type` text NOT NULL,
	`actor_id` text,
	`action` text NOT NULL,
	`target_type` text,
	`target_id` text,
	`metadata` text,
	`ip_prefix` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_audit_log_created_at` ON `audit_log` (`created_at`);--> statement-breakpoint
CREATE INDEX `idx_audit_log_target` ON `audit_log` (`target_type`,`target_id`);--> statement-breakpoint
CREATE INDEX `idx_audit_log_actor` ON `audit_log` (`actor_type`,`actor_id`);--> statement-breakpoint
CREATE TABLE `customers` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`aliases` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text
);
--> statement-breakpoint
CREATE INDEX `idx_customers_name` ON `customers` (`name`);--> statement-breakpoint
CREATE TABLE `detections` (
	`id` text PRIMARY KEY NOT NULL,
	`version_id` text NOT NULL,
	`video_id` text NOT NULL,
	`text` text NOT NULL,
	`normalized` text NOT NULL,
	`matched_customer_id` text,
	`source` text NOT NULL,
	`start_ms` integer,
	`frame_key` text,
	`confidence` real,
	`status` text DEFAULT 'pending' NOT NULL,
	`resolved_by` text,
	`resolved_at` integer,
	`resolution_note` text,
	FOREIGN KEY (`version_id`) REFERENCES `video_versions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`matched_customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_detections_version_id` ON `detections` (`version_id`);--> statement-breakpoint
CREATE INDEX `idx_detections_video_id_status` ON `detections` (`video_id`,`status`);--> statement-breakpoint
CREATE INDEX `idx_detections_matched_customer_id` ON `detections` (`matched_customer_id`);--> statement-breakpoint
CREATE TABLE `dev_outbox` (
	`id` text PRIMARY KEY NOT NULL,
	`to_email` text NOT NULL,
	`subject` text NOT NULL,
	`html` text NOT NULL,
	`text` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_dev_outbox_created_at` ON `dev_outbox` (`created_at`);--> statement-breakpoint
CREATE TABLE `ignored_orgs` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`normalized` text NOT NULL,
	`reason` text,
	`created_at` integer NOT NULL,
	`created_by` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ignored_orgs_normalized_unique` ON `ignored_orgs` (`normalized`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`payload` text,
	`created_at` integer NOT NULL,
	`read_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_notifications_user_id_read_at` ON `notifications` (`user_id`,`read_at`,`created_at`);--> statement-breakpoint
CREATE TABLE `otp_challenges` (
	`id` text PRIMARY KEY NOT NULL,
	`purpose` text NOT NULL,
	`email` text NOT NULL,
	`share_id` text,
	`code_hash` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`expires_at` integer NOT NULL,
	`consumed_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`share_id`) REFERENCES `shares`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_otp_challenges_email_purpose` ON `otp_challenges` (`email`,`purpose`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_otp_challenges_share_id` ON `otp_challenges` (`share_id`);--> statement-breakpoint
CREATE INDEX `idx_otp_challenges_expires_at` ON `otp_challenges` (`expires_at`);--> statement-breakpoint
CREATE TABLE `rate_limits` (
	`key` text PRIMARY KEY NOT NULL,
	`window_start` integer NOT NULL,
	`count` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_rate_limits_window_start` ON `rate_limits` (`window_start`);--> statement-breakpoint
CREATE TABLE `search_chunks` (
	`id` text PRIMARY KEY NOT NULL,
	`video_id` text NOT NULL,
	`version_id` text NOT NULL,
	`kind` text NOT NULL,
	`start_ms` integer,
	`end_ms` integer,
	`text` text NOT NULL,
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`version_id`) REFERENCES `video_versions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_search_chunks_video_id` ON `search_chunks` (`video_id`);--> statement-breakpoint
CREATE INDEX `idx_search_chunks_version_id` ON `search_chunks` (`version_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id_hash` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`ip_prefix` text,
	`user_agent` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_sessions_user_id` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_sessions_expires_at` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `share_items` (
	`share_id` text NOT NULL,
	`video_id` text NOT NULL,
	`position` integer NOT NULL,
	PRIMARY KEY(`share_id`, `video_id`),
	FOREIGN KEY (`share_id`) REFERENCES `shares`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_share_items_video_id` ON `share_items` (`video_id`);--> statement-breakpoint
CREATE TABLE `share_recipients` (
	`share_id` text NOT NULL,
	`email` text NOT NULL,
	`invited_at` integer NOT NULL,
	PRIMARY KEY(`share_id`, `email`),
	FOREIGN KEY (`share_id`) REFERENCES `shares`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `shares` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`created_by` text NOT NULL,
	`title` text,
	`message` text,
	`expires_at` integer,
	`revoked_at` integer,
	`watermark` integer DEFAULT true NOT NULL,
	`named_ack_at` integer,
	`flagged_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shares_token_hash_unique` ON `shares` (`token_hash`);--> statement-breakpoint
CREATE INDEX `idx_shares_created_by_created_at` ON `shares` (`created_by`,`created_at`);--> statement-breakpoint
CREATE TABLE `source_files` (
	`id` text PRIMARY KEY NOT NULL,
	`video_id` text NOT NULL,
	`key` text NOT NULL,
	`name` text NOT NULL,
	`size` integer NOT NULL,
	`content_type` text,
	`created_at` integer NOT NULL,
	`created_by` text,
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_source_files_video_id` ON `source_files` (`video_id`);--> statement-breakpoint
CREATE TABLE `taxonomy_terms` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_taxonomy_terms_kind_slug` ON `taxonomy_terms` (`kind`,`slug`);--> statement-breakpoint
CREATE TABLE `uploads` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`key` text NOT NULL,
	`r2_upload_id` text,
	`video_id` text,
	`filename` text NOT NULL,
	`size` integer,
	`content_type` text,
	`part_size` integer,
	`parts` text,
	`created_by` text,
	`created_at` integer NOT NULL,
	`completed_at` integer,
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_uploads_video_id` ON `uploads` (`video_id`);--> statement-breakpoint
CREATE INDEX `idx_uploads_created_at` ON `uploads` (`created_at`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`name` text,
	`role` text DEFAULT 'member' NOT NULL,
	`created_at` integer NOT NULL,
	`last_login_at` integer,
	`disabled_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);--> statement-breakpoint
CREATE TABLE `video_analysis` (
	`version_id` text PRIMARY KEY NOT NULL,
	`transcript` text,
	`ocr` text,
	`summary` text,
	`chapters` text,
	`suggestions` text,
	`language_detected` text,
	`models` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`version_id`) REFERENCES `video_versions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `video_customers` (
	`video_id` text NOT NULL,
	`customer_id` text NOT NULL,
	PRIMARY KEY(`video_id`, `customer_id`),
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_video_customers_customer_id` ON `video_customers` (`customer_id`);--> statement-breakpoint
CREATE TABLE `video_use_cases` (
	`video_id` text NOT NULL,
	`term_id` text NOT NULL,
	PRIMARY KEY(`video_id`, `term_id`),
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`term_id`) REFERENCES `taxonomy_terms`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_video_use_cases_term_id` ON `video_use_cases` (`term_id`);--> statement-breakpoint
CREATE TABLE `video_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`video_id` text NOT NULL,
	`number` integer NOT NULL,
	`status` text DEFAULT 'uploading' NOT NULL,
	`source_key` text,
	`source_size` integer,
	`source_name` text,
	`duration_ms` integer,
	`width` integer,
	`height` integer,
	`hls_prefix` text,
	`poster_key` text,
	`workflow_id` text,
	`error` text,
	`created_at` integer NOT NULL,
	`created_by` text,
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_video_versions_video_number` ON `video_versions` (`video_id`,`number`);--> statement-breakpoint
CREATE TABLE `videos` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`status` text DEFAULT 'processing' NOT NULL,
	`section` text,
	`service_line_id` text,
	`offer_id` text,
	`language` text,
	`owner_user_id` text,
	`current_version_id` text,
	`published_version_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`published_at` integer,
	`archived_at` integer,
	`created_by` text,
	FOREIGN KEY (`service_line_id`) REFERENCES `taxonomy_terms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`offer_id`) REFERENCES `taxonomy_terms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`current_version_id`) REFERENCES `video_versions`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`published_version_id`) REFERENCES `video_versions`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_videos_status_published_at` ON `videos` (`status`,`published_at`);--> statement-breakpoint
CREATE INDEX `idx_videos_section_status_published_at` ON `videos` (`section`,`status`,`published_at`);--> statement-breakpoint
CREATE INDEX `idx_videos_service_line_id` ON `videos` (`service_line_id`);--> statement-breakpoint
CREATE INDEX `idx_videos_offer_id` ON `videos` (`offer_id`);--> statement-breakpoint
CREATE INDEX `idx_videos_owner_user_id` ON `videos` (`owner_user_id`);--> statement-breakpoint
CREATE INDEX `idx_videos_current_version_id` ON `videos` (`current_version_id`);--> statement-breakpoint
CREATE INDEX `idx_videos_published_version_id` ON `videos` (`published_version_id`);--> statement-breakpoint
CREATE TABLE `view_events` (
	`id` text PRIMARY KEY NOT NULL,
	`share_id` text NOT NULL,
	`viewer_id` text NOT NULL,
	`video_id` text NOT NULL,
	`type` text NOT NULL,
	`position_ms` integer DEFAULT 0 NOT NULL,
	`watched_ms` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`share_id`) REFERENCES `shares`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`viewer_id`) REFERENCES `viewers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_view_events_share_id_created_at` ON `view_events` (`share_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_view_events_viewer_id` ON `view_events` (`viewer_id`);--> statement-breakpoint
CREATE INDEX `idx_view_events_video_id` ON `view_events` (`video_id`);--> statement-breakpoint
CREATE INDEX `idx_view_events_created_at` ON `view_events` (`created_at`);--> statement-breakpoint
CREATE TABLE `view_stats` (
	`share_id` text NOT NULL,
	`viewer_id` text NOT NULL,
	`video_id` text NOT NULL,
	`opens` integer DEFAULT 0 NOT NULL,
	`plays` integer DEFAULT 0 NOT NULL,
	`watched_ms` integer DEFAULT 0 NOT NULL,
	`max_position_ms` integer DEFAULT 0 NOT NULL,
	`completed` integer DEFAULT false NOT NULL,
	`last_at` integer NOT NULL,
	PRIMARY KEY(`share_id`, `viewer_id`, `video_id`),
	FOREIGN KEY (`share_id`) REFERENCES `shares`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`viewer_id`) REFERENCES `viewers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_view_stats_viewer_id` ON `view_stats` (`viewer_id`);--> statement-breakpoint
CREATE INDEX `idx_view_stats_video_id` ON `view_stats` (`video_id`);--> statement-breakpoint
CREATE TABLE `viewer_sessions` (
	`id_hash` text PRIMARY KEY NOT NULL,
	`viewer_id` text NOT NULL,
	`share_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`viewer_id`) REFERENCES `viewers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`share_id`) REFERENCES `shares`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_viewer_sessions_viewer_id` ON `viewer_sessions` (`viewer_id`);--> statement-breakpoint
CREATE INDEX `idx_viewer_sessions_share_id` ON `viewer_sessions` (`share_id`);--> statement-breakpoint
CREATE INDEX `idx_viewer_sessions_expires_at` ON `viewer_sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `viewers` (
	`id` text PRIMARY KEY NOT NULL,
	`share_id` text NOT NULL,
	`email` text NOT NULL,
	`domain` text NOT NULL,
	`origin` text NOT NULL,
	`first_verified_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	FOREIGN KEY (`share_id`) REFERENCES `shares`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_viewers_share_email` ON `viewers` (`share_id`,`email`);