-- Down migration for 0007. Not applied by the test runner or by this change.
ALTER TABLE `uploads` DROP COLUMN `synthetic`;
