-- Rebrand company/customer/page identifiers to Rain and seed rain.app sign-in domain.
PRAGMA foreign_keys=OFF;
--> statement-breakpoint
INSERT OR IGNORE INTO `allowed_domains` (`domain`, `created_at`, `created_by`) VALUES
	('rain.app', CAST(strftime('%s', 'now') AS INTEGER) * 1000, NULL);
--> statement-breakpoint
DROP TABLE IF EXISTS `company_facts__rain`;
--> statement-breakpoint
CREATE TABLE `company_facts__rain` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`company` text NOT NULL CHECK (`company` IN ('rain')),
	`kind` text NOT NULL CHECK (`kind` IN ('fact', 'rate_card', 'skill')),
	`subject` text NOT NULL CHECK (length(`subject`) BETWEEN 1 AND 200),
	`value` text NOT NULL CHECK (length(`value`) BETWEEN 1 AND 500),
	`source` text NOT NULL CHECK (length(`source`) BETWEEN 1 AND 8000 AND instr(`source`, `value`) > 0),
	`owner_section` text NOT NULL CHECK (`owner_section` IN (
		'videos', 'shares', 'bid', 'bid.qualify', 'bid.solution', 'bid.pricing',
		'bid.pricing.approve', 'bid.drafting', 'bid.reviews', 'bid.approve', 'winloss',
		'knowledge', 'access.admin', 'platform.admin'
	)),
	`verified_at` integer,
	`review_due_at` integer NOT NULL CHECK (`review_due_at` > 0),
	`created_at` integer NOT NULL,
	`created_by` text NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by` text NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CHECK (`verified_at` IS NULL OR `verified_at` > 0)
);
--> statement-breakpoint
INSERT OR IGNORE INTO `company_facts__rain` (
	`id`, `tenant_id`, `company`, `kind`, `subject`, `value`, `source`, `owner_section`,
	`verified_at`, `review_due_at`, `created_at`, `created_by`, `updated_at`, `updated_by`
)
SELECT
	`id`, `tenant_id`, 'rain', `kind`, `subject`, `value`, `source`, `owner_section`,
	`verified_at`, `review_due_at`, `created_at`, `created_by`, `updated_at`, `updated_by`
FROM `company_facts`;
--> statement-breakpoint
DROP TABLE `company_facts`;
--> statement-breakpoint
ALTER TABLE `company_facts__rain` RENAME TO `company_facts`;
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_company_facts_identity` ON `company_facts` (`tenant_id`, `company`, `kind`, `subject`, `owner_section`);
--> statement-breakpoint
CREATE INDEX `idx_company_facts_owner_due` ON `company_facts` (`owner_section`, `review_due_at`);
--> statement-breakpoint
CREATE INDEX `idx_company_facts_tenant` ON `company_facts` (`tenant_id`);
--> statement-breakpoint
CREATE INDEX `idx_company_facts_tenant_due` ON `company_facts` (`tenant_id`, `review_due_at`, `subject`);
--> statement-breakpoint
DROP TABLE IF EXISTS `bids__rain`;
--> statement-breakpoint
CREATE TABLE `bids__rain` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`title` text NOT NULL CHECK (length(`title`) BETWEEN 1 AND 200),
	`company` text NOT NULL CHECK (`company` IN ('rain')),
	`template_id` text NOT NULL CHECK (`template_id` = 'proposal-v1'),
	`template_version` integer NOT NULL CHECK (`template_version` = 1),
	`rfp_item_id` text,
	`rfp_text` text NOT NULL CHECK (length(`rfp_text`) <= 100000),
	`context` text NOT NULL CHECK (length(`context`) <= 8000),
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`rfp_item_id`) REFERENCES `source_items`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `bids__rain` (
	`id`, `tenant_id`, `title`, `company`, `template_id`, `template_version`,
	`rfp_item_id`, `rfp_text`, `context`, `created_by`, `created_at`, `updated_at`
)
SELECT
	`id`, `tenant_id`, `title`, 'rain', `template_id`, `template_version`,
	`rfp_item_id`, `rfp_text`, `context`, `created_by`, `created_at`, `updated_at`
FROM `bids`;
--> statement-breakpoint
DROP TABLE `bids`;
--> statement-breakpoint
ALTER TABLE `bids__rain` RENAME TO `bids`;
--> statement-breakpoint
CREATE INDEX `idx_bids_tenant_updated` ON `bids` (`tenant_id`, `updated_at`);
--> statement-breakpoint
DROP TABLE IF EXISTS `landing_doc_shares__rain`;
--> statement-breakpoint
CREATE TABLE `landing_doc_shares__rain` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL CHECK (`page_id` IN ('rain')),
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
INSERT INTO `landing_doc_shares__rain` (
	`id`, `page_id`, `created_by`, `token_hash`, `token_enc`, `expires_at`, `password_hash`,
	`download_allowed`, `watermark_enabled`, `film`, `anonymized`, `revoked_at`, `created_at`
)
SELECT
	`id`, 'rain', `created_by`, `token_hash`, `token_enc`, `expires_at`, `password_hash`,
	`download_allowed`, `watermark_enabled`, `film`, `anonymized`, `revoked_at`, `created_at`
FROM `landing_doc_shares`;
--> statement-breakpoint
DROP TABLE `landing_doc_shares`;
--> statement-breakpoint
ALTER TABLE `landing_doc_shares__rain` RENAME TO `landing_doc_shares`;
--> statement-breakpoint
CREATE UNIQUE INDEX `landing_doc_shares_token_hash` ON `landing_doc_shares` (`token_hash`);
--> statement-breakpoint
CREATE INDEX `idx_landing_doc_shares_page` ON `landing_doc_shares` (`page_id`, `created_at`);
--> statement-breakpoint
UPDATE `landing_opens` SET `page_id` = 'rain' WHERE `page_id` IN ('mantu', 'amaris', 'montu');
--> statement-breakpoint
DROP TABLE IF EXISTS `personalized_landings__rain`;
--> statement-breakpoint
CREATE TABLE `personalized_landings__rain` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`customer` text NOT NULL CHECK (`customer` IN ('rain')),
	`recipient_company` text NOT NULL DEFAULT '',
	`title` text NOT NULL,
	`status` text NOT NULL DEFAULT 'draft' CHECK (`status` IN ('draft', 'published', 'archived')),
	`archetype` text NOT NULL DEFAULT 'cinematic-screening',
	`anonymized` integer NOT NULL DEFAULT 0 CHECK (`anonymized` IN (0, 1)),
	`spec_json` text NOT NULL,
	`pack_json` text NOT NULL,
	`quality_json` text NOT NULL,
	`sources_json` text NOT NULL DEFAULT '[]',
	`engine` text NOT NULL DEFAULT 'deterministic',
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`published_at` integer,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
INSERT INTO `personalized_landings__rain` (
	`id`, `slug`, `customer`, `recipient_company`, `title`, `status`, `archetype`,
	`anonymized`, `spec_json`, `pack_json`, `quality_json`, `sources_json`, `engine`,
	`created_by`, `created_at`, `updated_at`, `published_at`
)
SELECT
	`id`, `slug`, 'rain', `recipient_company`, `title`, `status`, `archetype`,
	`anonymized`, `spec_json`, `pack_json`, `quality_json`, `sources_json`, `engine`,
	`created_by`, `created_at`, `updated_at`, `published_at`
FROM `personalized_landings`;
--> statement-breakpoint
DROP TABLE `personalized_landings`;
--> statement-breakpoint
ALTER TABLE `personalized_landings__rain` RENAME TO `personalized_landings`;
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_personalized_landings_slug` ON `personalized_landings` (`slug`);
--> statement-breakpoint
CREATE INDEX `idx_personalized_landings_updated` ON `personalized_landings` (`updated_at`);
--> statement-breakpoint
CREATE INDEX `idx_personalized_landings_status_slug` ON `personalized_landings` (`status`, `slug`);
--> statement-breakpoint
CREATE INDEX `idx_personalized_landings_customer_status_updated` ON `personalized_landings` (`customer`, `status`, `updated_at`, `id`);
--> statement-breakpoint
CREATE INDEX `idx_personalized_landings_status_updated` ON `personalized_landings` (`status`, `updated_at`, `id`);
--> statement-breakpoint
CREATE INDEX `idx_personalized_landings_customer_updated` ON `personalized_landings` (`customer`, `updated_at`, `id`);
--> statement-breakpoint
DROP TABLE IF EXISTS `gtm_abm_batches__rain`;
--> statement-breakpoint
CREATE TABLE `gtm_abm_batches__rain` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text,
	`name` text NOT NULL,
	`customer` text NOT NULL DEFAULT 'rain',
	`archetype` text NOT NULL DEFAULT 'cinematic-screening',
	`anonymized` integer NOT NULL DEFAULT 0,
	`total_accounts` integer NOT NULL DEFAULT 0,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `gtm_campaigns`(`id`) ON DELETE SET NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `gtm_abm_batches_customer_check` CHECK(`customer` IN ('rain')),
	CONSTRAINT `gtm_abm_batches_anonymized_check` CHECK(`anonymized` IN (0, 1))
);
--> statement-breakpoint
INSERT INTO `gtm_abm_batches__rain` (
	`id`, `campaign_id`, `name`, `customer`, `archetype`, `anonymized`, `total_accounts`, `created_by`, `created_at`
)
SELECT
	`id`, `campaign_id`, `name`, 'rain', `archetype`, `anonymized`, `total_accounts`, `created_by`, `created_at`
FROM `gtm_abm_batches`;
--> statement-breakpoint
DROP TABLE `gtm_abm_batches`;
--> statement-breakpoint
ALTER TABLE `gtm_abm_batches__rain` RENAME TO `gtm_abm_batches`;
--> statement-breakpoint
CREATE INDEX `idx_gtm_abm_batches_created` ON `gtm_abm_batches` (`created_at`);
--> statement-breakpoint
PRAGMA foreign_keys=ON;
