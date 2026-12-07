-- Down migration for 0037_elephant_velocity_trust.sql
DROP TABLE IF EXISTS `push_subscriptions`;
DROP TABLE IF EXISTS `trust_subprocessors`;
DROP TABLE IF EXISTS `trust_artifacts`;
DROP TABLE IF EXISTS `release_versions`;
DROP TABLE IF EXISTS `release_channels`;
DROP TABLE IF EXISTS `pricing_quotes`;
