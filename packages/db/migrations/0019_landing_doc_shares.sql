-- A landing page shared as a document. The token is stored as a hash, plus a sealed copy
-- so the sender can reveal the link again. Download and watermark start off.
-- Down migration: packages/db/down/0019_landing_doc_shares.sql
CREATE TABLE `landing_doc_shares` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL CHECK (`page_id` IN ('amaris', 'montu')),
	`created_by` text NOT NULL,
	`token_hash` text NOT NULL,
	`token_enc` text NOT NULL,
	`expires_at` integer NOT NULL,
	`password_hash` text,
	`download_allowed` integer NOT NULL DEFAULT 0 CHECK (`download_allowed` IN (0, 1)),
	`watermark_enabled` integer NOT NULL DEFAULT 0 CHECK (`watermark_enabled` IN (0, 1)),
	`film` text,
	`anonymized` integer NOT NULL DEFAULT 0 CHECK (`anonymized` IN (0, 1)),
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `landing_doc_shares_token_hash` ON `landing_doc_shares` (`token_hash`);
--> statement-breakpoint
CREATE INDEX `idx_landing_doc_shares_page` ON `landing_doc_shares` (`page_id`, `created_at`);
--> statement-breakpoint
CREATE TABLE `landing_doc_recipients` (
	`share_id` text NOT NULL,
	`email` text NOT NULL,
	PRIMARY KEY (`share_id`, `email`),
	FOREIGN KEY (`share_id`) REFERENCES `landing_doc_shares`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `landing_doc_opens` (
	`id` text PRIMARY KEY NOT NULL,
	`share_id` text NOT NULL,
	`email` text NOT NULL,
	`forwarded` integer NOT NULL DEFAULT 0 CHECK (`forwarded` IN (0, 1)),
	`created_at` integer NOT NULL,
	FOREIGN KEY (`share_id`) REFERENCES `landing_doc_shares`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX `landing_doc_opens_share_email` ON `landing_doc_opens` (`share_id`, `email`);
--> statement-breakpoint
CREATE TABLE `landing_doc_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`share_id` text NOT NULL,
	`email` text NOT NULL,
	`code_hash` text NOT NULL,
	`attempts` integer NOT NULL DEFAULT 0,
	`expires_at` integer NOT NULL,
	`consumed_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`share_id`) REFERENCES `landing_doc_shares`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `idx_landing_doc_codes_share` ON `landing_doc_codes` (`share_id`, `email`, `created_at`);
--> statement-breakpoint
CREATE TABLE `landing_doc_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`share_id` text NOT NULL,
	`email` text NOT NULL,
	`token_hash` text NOT NULL,
	`password_ok` integer NOT NULL DEFAULT 0 CHECK (`password_ok` IN (0, 1)),
	`password_attempts` integer NOT NULL DEFAULT 0,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`share_id`) REFERENCES `landing_doc_shares`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX `landing_doc_sessions_token_hash` ON `landing_doc_sessions` (`token_hash`);
