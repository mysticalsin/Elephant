-- Down migration for 0016. Drops only the bid tables.
DROP TABLE IF EXISTS `bid_shares`;
--> statement-breakpoint
DROP TABLE IF EXISTS `bid_fields`;
--> statement-breakpoint
DROP TABLE IF EXISTS `bids`;
