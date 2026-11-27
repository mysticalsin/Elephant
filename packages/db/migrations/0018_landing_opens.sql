-- Who opened a landing page. Written only after Accept. Append-only.
-- Not screening watch history and not viewer_consents. The daily retention job does not mention this table.
-- Down migration: packages/db/down/0018_landing_opens.sql
CREATE TABLE `landing_opens` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL CHECK (length(`page_id`) BETWEEN 1 AND 64),
	`visitor_label` text NOT NULL CHECK (length(`visitor_label`) BETWEEN 1 AND 80),
	`opened_at` integer NOT NULL CHECK (`opened_at` > 0)
);
--> statement-breakpoint
CREATE INDEX `idx_landing_opens_page` ON `landing_opens` (`page_id`, `opened_at`);
