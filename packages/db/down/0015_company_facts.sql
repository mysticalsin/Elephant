-- Down migration for 0015. Drops only the facts tables.
DROP TABLE IF EXISTS `company_fact_revisions`;
--> statement-breakpoint
DROP TABLE IF EXISTS `company_facts`;
