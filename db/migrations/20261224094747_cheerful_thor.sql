CREATE TABLE `groups_erasure_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`group_id` text,
	`user_id` text,
	`drafts_prefixes` text,
	`step` text NOT NULL,
	`status` text NOT NULL,
	`attempts` integer NOT NULL,
	`last_error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`queued_at` integer NOT NULL,
	CONSTRAINT "groups_erasure_jobs_kind" CHECK("groups_erasure_jobs"."kind" IN ('disband', 'leave', 'withdraw')),
	CONSTRAINT "groups_erasure_jobs_step" CHECK("groups_erasure_jobs"."step" IN ('attendance', 'ticket', 'merch', 'catalog', 'notification', 'objects', 'group')),
	CONSTRAINT "groups_erasure_jobs_status" CHECK("groups_erasure_jobs"."status" IN ('running', 'failed')),
	CONSTRAINT "groups_erasure_jobs_attempts" CHECK("groups_erasure_jobs"."attempts" BETWEEN 0 AND 5)
);
--> statement-breakpoint
CREATE INDEX `groups_erasure_jobs_status_queued_at` ON `groups_erasure_jobs` (`status`,`queued_at`);