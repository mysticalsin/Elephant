-- The upload that creates a story remembers whether it is synthetic.
-- Copied into videos.synthetic by the video insert. Local only. Not applied remotely.
-- Pull request 10 also numbers a migration 0007. A rebase of that pull request renumbers its file.
ALTER TABLE `uploads` ADD `synthetic` integer DEFAULT 0 NOT NULL;
