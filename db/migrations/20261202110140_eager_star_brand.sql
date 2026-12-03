CREATE TABLE `groups_recovery_links` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`group_id` text NOT NULL,
	`created_by` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`revoked_at` integer,
	`recovery_attempts` text DEFAULT '{}' NOT NULL,
	`completed_recovery_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `groups_users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`group_id`) REFERENCES `groups_groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `groups_users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "groups_recovery_different_user" CHECK("groups_recovery_links"."user_id" <> "groups_recovery_links"."created_by")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `groups_recovery_links_token_hash_unique` ON `groups_recovery_links` (`token_hash`);--> statement-breakpoint
ALTER TABLE `auth_session` ADD `recoveryId` text;