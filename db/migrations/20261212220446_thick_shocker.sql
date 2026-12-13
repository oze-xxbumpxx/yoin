CREATE TABLE `catalog_concert_change_notices` (
	`concert_id` text NOT NULL,
	`user_id` text NOT NULL,
	`group_id` text NOT NULL,
	`changed` integer NOT NULL,
	`changed_at` integer NOT NULL,
	PRIMARY KEY(`concert_id`, `user_id`),
	FOREIGN KEY (`concert_id`) REFERENCES `catalog_concerts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `groups_users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`group_id`) REFERENCES `groups_groups`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "catalog_concert_change_notices_changed" CHECK("catalog_concert_change_notices"."changed" BETWEEN 1 AND 7)
);
--> statement-breakpoint
CREATE INDEX `catalog_concert_change_notices_user_id` ON `catalog_concert_change_notices` (`user_id`);--> statement-breakpoint
CREATE INDEX `catalog_concert_change_notices_group_id` ON `catalog_concert_change_notices` (`group_id`);--> statement-breakpoint
CREATE TABLE `catalog_setlist_items` (
	`id` text PRIMARY KEY NOT NULL,
	`concert_id` text NOT NULL,
	`position` integer NOT NULL,
	`title` text NOT NULL,
	`artist_id` text,
	`note` text,
	FOREIGN KEY (`concert_id`) REFERENCES `catalog_setlists`(`concert_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`artist_id`) REFERENCES `catalog_artists`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "catalog_setlist_items_position" CHECK("catalog_setlist_items"."position" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `catalog_setlist_items_concert_position` ON `catalog_setlist_items` (`concert_id`,`position`);--> statement-breakpoint
CREATE TABLE `catalog_setlists` (
	`concert_id` text PRIMARY KEY NOT NULL,
	`version` integer NOT NULL,
	`updated_by` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`concert_id`) REFERENCES `catalog_concerts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`updated_by`) REFERENCES `groups_users`(`id`) ON UPDATE no action ON DELETE restrict
);
