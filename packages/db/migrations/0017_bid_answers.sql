-- Pictures and videos placed on a bid, and the review that marks the answer ready.
-- These rows go when the bid is deleted. The daily retention job does not mention them.
-- Down migration: packages/db/down/0017_bid_answers.sql
CREATE TABLE `bid_assets` (
	`id` text PRIMARY KEY NOT NULL,
	`bid_id` text NOT NULL,
	`kind` text NOT NULL CHECK (`kind` IN ('image', 'video')),
	`name` text NOT NULL CHECK (length(`name`) BETWEEN 1 AND 200),
	`media_type` text NOT NULL CHECK (`media_type` IN ('image/png', 'image/jpeg', 'video/mp4')),
	`byte_size` integer NOT NULL CHECK (`byte_size` > 0 AND `byte_size` <= 8388608),
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`bid_id`) REFERENCES `bids`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_bid_assets_bid` ON `bid_assets` (`bid_id`);
--> statement-breakpoint
CREATE TABLE `bid_reviews` (
	`bid_id` text PRIMARY KEY NOT NULL,
	`reviewed_by` text NOT NULL,
	`reviewed_at` integer NOT NULL,
	FOREIGN KEY (`bid_id`) REFERENCES `bids`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`reviewed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
