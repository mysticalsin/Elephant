-- Add the 7 dedicated GTM RBAC sections to role_sections and grant them to role_admin.
-- Down migration: packages/db/down/0039_gtm_sections.sql
DROP TABLE IF EXISTS `role_sections__gtm`;
--> statement-breakpoint
CREATE TABLE `role_sections__gtm` (
	`role_id` text NOT NULL,
	`section` text NOT NULL,
	PRIMARY KEY (`role_id`, `section`),
	FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON UPDATE no action ON DELETE cascade,
	CHECK (`section` IN (
		'videos', 'shares', 'bid', 'bid.qualify', 'bid.solution', 'bid.pricing',
		'bid.pricing.approve', 'bid.drafting', 'bid.reviews', 'bid.approve', 'winloss',
		'knowledge',
		'gtm.crm', 'gtm.outreach', 'gtm.inbox', 'gtm.agent', 'gtm.connections', 'gtm.skills', 'gtm.analytics',
		'access.admin', 'platform.admin'
	))
);
--> statement-breakpoint
INSERT INTO `role_sections__gtm` (`role_id`, `section`)
SELECT `role_id`, `section` FROM `role_sections`;
--> statement-breakpoint
DROP TABLE `role_sections`;
--> statement-breakpoint
ALTER TABLE `role_sections__gtm` RENAME TO `role_sections`;
--> statement-breakpoint
INSERT OR IGNORE INTO `role_sections` (`role_id`, `section`) VALUES
	('role_admin', 'gtm.crm'),
	('role_admin', 'gtm.outreach'),
	('role_admin', 'gtm.inbox'),
	('role_admin', 'gtm.agent'),
	('role_admin', 'gtm.connections'),
	('role_admin', 'gtm.skills'),
	('role_admin', 'gtm.analytics');
