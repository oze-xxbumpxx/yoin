CREATE TABLE `erasure_log` (
	`job_id` text NOT NULL,
	`accepted_at` integer NOT NULL,
	`group_id` text,
	`user_id` text,
	`joined_at` integer,
	PRIMARY KEY(`job_id`, `accepted_at`)
);
CREATE INDEX `erasure_log_accepted_at` ON `erasure_log` (`accepted_at`);
