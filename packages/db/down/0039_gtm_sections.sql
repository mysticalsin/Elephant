-- Down migration for 0039_gtm_sections.sql. Not applied by Wrangler.
DELETE FROM `role_sections` WHERE `section` IN (
	'gtm.crm', 'gtm.outreach', 'gtm.inbox', 'gtm.agent', 'gtm.connections', 'gtm.skills', 'gtm.analytics'
);
--> statement-breakpoint
DROP TABLE IF EXISTS `role_sections__pre_gtm`;
--> statement-breakpoint
CREATE TABLE `role_sections__pre_gtm` (
	`role_id` text NOT NULL,
	`section` text NOT NULL,
	PRIMARY KEY (`role_id`, `section`),
	FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON UPDATE no action ON DELETE cascade,
	CHECK (`section` IN (
		'videos', 'shares', 'bid', 'bid.qualify', 'bid.solution', 'bid.pricing',
		'bid.pricing.approve', 'bid.drafting', 'bid.reviews', 'bid.approve', 'winloss',
		'knowledge', 'access.admin', 'platform.admin'
	))
);
--> statement-breakpoint
INSERT INTO `role_sections__pre_gtm` (`role_id`, `section`)
SELECT `role_id`, `section` FROM `role_sections`;
--> statement-breakpoint
DROP TABLE `role_sections`;
--> statement-breakpoint
ALTER TABLE `role_sections__pre_gtm` RENAME TO `role_sections`;
