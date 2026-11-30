CREATE TABLE `groups_invite_links` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`created_by` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`max_uses` integer NOT NULL,
	`used_count` integer DEFAULT 0 NOT NULL,
	`revoked_at` integer,
	FOREIGN KEY (`group_id`) REFERENCES `groups_groups`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "groups_invite_limits" CHECK("groups_invite_links"."max_uses" BETWEEN 1 AND 10 AND "groups_invite_links"."used_count" BETWEEN 0 AND "groups_invite_links"."max_uses")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `groups_invite_links_token_hash_unique` ON `groups_invite_links` (`token_hash`);--> statement-breakpoint
CREATE TABLE `groups_members` (
	`group_id` text NOT NULL,
	`user_id` text NOT NULL,
	`joined_at` integer NOT NULL,
	`status` text NOT NULL,
	PRIMARY KEY(`group_id`, `user_id`),
	FOREIGN KEY (`group_id`) REFERENCES `groups_groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `groups_users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "groups_members_status" CHECK("groups_members"."status" IN ('active', 'leaving'))
);
--> statement-breakpoint
CREATE TABLE `groups_setup_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`failed_count` integer DEFAULT 0 NOT NULL,
	`locked_until` integer,
	`owner_user_id` text,
	`recovery_attempts` text DEFAULT '{}' NOT NULL,
	`completed_recovery_id` text,
	FOREIGN KEY (`owner_user_id`) REFERENCES `groups_users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "groups_one_setup_state" CHECK("groups_setup_state"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE `groups_users` (
	`id` text PRIMARY KEY NOT NULL,
	`auth_user_id` text NOT NULL,
	`display_name` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "groups_users_status" CHECK("groups_users"."status" IN ('active', 'withdrawing'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `groups_users_auth_user_id_unique` ON `groups_users` (`auth_user_id`);--> statement-breakpoint
CREATE TABLE `groups_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `groups_users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "groups_kind" CHECK("groups_groups"."kind" IN ('shared', 'personal')),
	CONSTRAINT "groups_status" CHECK("groups_groups"."status" IN ('active', 'disbanding'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `groups_one_personal` ON `groups_groups` (`owner_user_id`) WHERE "groups_groups"."kind" = 'personal';--> statement-breakpoint
CREATE TABLE `write_guards` (
	`ok` integer NOT NULL,
	CONSTRAINT "write_guard" CHECK("write_guards"."ok" = 1)
);
