-- Down migration for 0016. Drops the bid tables.
-- Later tables that reference bids are dropped first so this down does not leave them behind.
DROP TABLE IF EXISTS `bid_send_confirmations`;
--> statement-breakpoint
DROP TABLE IF EXISTS `bid_reviews`;
--> statement-breakpoint
DROP TABLE IF EXISTS `bid_assets`;
--> statement-breakpoint
DROP TABLE IF EXISTS `bid_shares`;
--> statement-breakpoint
DROP TABLE IF EXISTS `bid_fields`;
--> statement-breakpoint
DROP TABLE IF EXISTS `bids`;
