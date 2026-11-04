-- The share token sealed with AES-GCM (key: Worker secret SHARE_LINK_KEY) so a creator can copy the link again.
-- Null for screenings created before this column existed: their link cannot be shown.
ALTER TABLE `shares` ADD `token_enc` text;
