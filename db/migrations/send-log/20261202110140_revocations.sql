CREATE TABLE `revocations` (
	`id` text PRIMARY KEY NOT NULL,
	`auth_user_id` text NOT NULL,
	`kept_passkey_id` text NOT NULL,
	`session_id` text NOT NULL,
	`recovery_link_id` text,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`revoked_at` integer,
	`abort_reason` text,
	CONSTRAINT `revocations_status_check` CHECK(`status` IN ('pending', 'completed', 'aborted'))
);
CREATE UNIQUE INDEX `revocations_one_pending_per_user` ON `revocations` (`auth_user_id`) WHERE `status` = 'pending';
