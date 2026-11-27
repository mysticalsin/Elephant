-- Down migration for 0019. Drops the landing document share tables only.
DROP TABLE IF EXISTS `landing_doc_sessions`;
--> statement-breakpoint
DROP TABLE IF EXISTS `landing_doc_codes`;
--> statement-breakpoint
DROP TABLE IF EXISTS `landing_doc_opens`;
--> statement-breakpoint
DROP TABLE IF EXISTS `landing_doc_recipients`;
--> statement-breakpoint
DROP TABLE IF EXISTS `landing_doc_shares`;
