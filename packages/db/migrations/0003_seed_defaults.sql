-- Defaults every environment starts with. INSERT OR IGNORE keeps the migration idempotent and never
-- overwrites rows an admin has since edited. Timestamps are integer epoch milliseconds.
INSERT OR IGNORE INTO `allowed_domains` (`domain`, `created_at`, `created_by`) VALUES
	('mantu.com', CAST(strftime('%s', 'now') AS INTEGER) * 1000, NULL),
	('amaris.com', CAST(strftime('%s', 'now') AS INTEGER) * 1000, NULL);
--> statement-breakpoint
INSERT OR IGNORE INTO `taxonomy_terms` (`id`, `kind`, `name`, `slug`, `position`, `active`, `created_at`) VALUES
	('01JSEED00000000000000DATA0', 'service_line', 'Data & AI', 'data-ai', 0, 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000);
