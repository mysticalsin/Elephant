-- Down migration for 0011. Not applied by Wrangler. Drops only the knowledge tables, their indexes and triggers.
-- 0008 and everything before it stays, including any rows already stored there.
DROP TRIGGER IF EXISTS `knowledge_chunks_au`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `knowledge_chunks_ad`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `knowledge_chunks_ai`;
--> statement-breakpoint
DROP TABLE IF EXISTS `knowledge_fts`;
--> statement-breakpoint
DROP INDEX IF EXISTS `idx_knowledge_chunks_tenant`;
--> statement-breakpoint
DROP INDEX IF EXISTS `idx_knowledge_chunks_item`;
--> statement-breakpoint
DROP INDEX IF EXISTS `uq_knowledge_chunks_version_ordinal`;
--> statement-breakpoint
DROP TABLE IF EXISTS `knowledge_chunks`;
--> statement-breakpoint
DROP INDEX IF EXISTS `idx_item_versions_item`;
--> statement-breakpoint
DROP INDEX IF EXISTS `uq_item_versions_tenant_sha`;
--> statement-breakpoint
DROP TABLE IF EXISTS `item_versions`;
--> statement-breakpoint
DROP INDEX IF EXISTS `idx_source_items_filters`;
--> statement-breakpoint
DROP INDEX IF EXISTS `idx_source_items_source`;
--> statement-breakpoint
DROP INDEX IF EXISTS `uq_source_items_tenant_sha`;
--> statement-breakpoint
DROP TABLE IF EXISTS `source_items`;
--> statement-breakpoint
DROP INDEX IF EXISTS `idx_knowledge_sources_tenant`;
--> statement-breakpoint
DROP INDEX IF EXISTS `uq_knowledge_sources_tenant_adapter`;
--> statement-breakpoint
DROP TABLE IF EXISTS `knowledge_sources`;
