-- Down migration for 0017. Drops the answer tables and leaves the bid tables.
DROP TABLE IF EXISTS `bid_reviews`;
--> statement-breakpoint
DROP TABLE IF EXISTS `bid_assets`;
