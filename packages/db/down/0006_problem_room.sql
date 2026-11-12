-- Down migration for 0006. Not applied by the test runner or by this change.
-- Drops only the tables and the column that 0006 added.
DROP TABLE IF EXISTS `buyer_content_clock`;
--> statement-breakpoint
DROP TABLE IF EXISTS `champion_briefs`;
--> statement-breakpoint
DROP TABLE IF EXISTS `calculator_opens`;
--> statement-breakpoint
DROP TABLE IF EXISTS `assumption_entries`;
--> statement-breakpoint
DROP TABLE IF EXISTS `proof_bindings`;
--> statement-breakpoint
DROP TABLE IF EXISTS `problem_templates`;
--> statement-breakpoint
ALTER TABLE `videos` DROP COLUMN `synthetic`;
