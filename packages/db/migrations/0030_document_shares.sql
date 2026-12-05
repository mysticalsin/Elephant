-- Heavy documents shared like a screening. Bytes live in R2 under documents/<id>/original/.
-- access_mode matches shares.access_mode from 0029: email confirms an address, public does not.
-- The share row is created when the multipart upload completes. Existing screenings are untouched.
-- Down migration: packages/db/down/0030_document_shares.sql
CREATE TABLE `documents` (
	`id` text PRIMARY KEY NOT NULL,
	`created_by` text NOT NULL,
	`title` text NOT NULL,
	`filename` text NOT NULL,
	`content_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`r2_key` text NOT NULL,
	`r2_upload_id` text,
	`part_size` integer NOT NULL,
	`parts` text,
	`status` text NOT NULL,
	`access_mode` text NOT NULL DEFAULT 'email',
	`expires_at` integer,
	`message` text,
	`claimed_at` integer,
	`created_at` integer NOT NULL,
	`completed_at` integer,
	`deleted_at` integer,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CHECK (`status` IN ('uploading', 'ready', 'aborted')),
	CHECK (`access_mode` IN ('email', 'public')),
	CHECK (`size_bytes` > 0)
);
--> statement-breakpoint
CREATE INDEX `idx_documents_owner_created` ON `documents` (`created_by`, `created_at`);
--> statement-breakpoint
CREATE TABLE `document_shares` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`created_by` text NOT NULL,
	`token_hash` text NOT NULL,
	`token_enc` text NOT NULL,
	`access_mode` text NOT NULL DEFAULT 'email',
	`expires_at` integer,
	`revoked_at` integer,
	`message` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON DELETE CASCADE,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CHECK (`access_mode` IN ('email', 'public'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `document_shares_token_hash` ON `document_shares` (`token_hash`);
--> statement-breakpoint
CREATE UNIQUE INDEX `document_shares_document_id` ON `document_shares` (`document_id`);
--> statement-breakpoint
CREATE INDEX `idx_document_shares_owner_created` ON `document_shares` (`created_by`, `created_at`);
--> statement-breakpoint
CREATE TABLE `document_viewers` (
	`id` text PRIMARY KEY NOT NULL,
	`share_id` text NOT NULL,
	`email` text NOT NULL,
	`domain` text NOT NULL,
	`first_verified_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	FOREIGN KEY (`share_id`) REFERENCES `document_shares`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_document_viewers_share_email` ON `document_viewers` (`share_id`, `email`);
--> statement-breakpoint
CREATE TABLE `document_viewer_sessions` (
	`id_hash` text PRIMARY KEY NOT NULL,
	`viewer_id` text NOT NULL,
	`share_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`viewer_id`) REFERENCES `document_viewers`(`id`) ON DELETE CASCADE,
	FOREIGN KEY (`share_id`) REFERENCES `document_shares`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `idx_document_viewer_sessions_share` ON `document_viewer_sessions` (`share_id`, `expires_at`);
--> statement-breakpoint
CREATE TABLE `document_otp_challenges` (
	`id` text PRIMARY KEY NOT NULL,
	`purpose` text NOT NULL,
	`email` text NOT NULL,
	`share_id` text,
	`code_hash` text NOT NULL,
	`attempts` integer NOT NULL DEFAULT 0,
	`expires_at` integer NOT NULL,
	`consumed_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`share_id`) REFERENCES `document_shares`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `idx_document_otp_share` ON `document_otp_challenges` (`share_id`, `email`, `created_at`);
