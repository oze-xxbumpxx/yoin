CREATE TABLE `attendance_attendance_records` (
	`attendance_id` text PRIMARY KEY NOT NULL,
	`seat` text,
	`comment` text,
	`hidden_companion_count` integer DEFAULT 0 NOT NULL,
	`recorded_at` integer NOT NULL,
	FOREIGN KEY (`attendance_id`) REFERENCES `attendance_attendances`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "attendance_attendance_records_hidden_companion_count" CHECK("attendance_attendance_records"."hidden_companion_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE `attendance_attendances` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`group_id` text,
	`concert_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `groups_users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`group_id`) REFERENCES `groups_groups`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`concert_id`) REFERENCES `catalog_concerts`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `attendance_attendances_user_concert` ON `attendance_attendances` (`user_id`,`concert_id`);--> statement-breakpoint
CREATE INDEX `attendance_attendances_group_concert` ON `attendance_attendances` (`group_id`,`concert_id`);--> statement-breakpoint
CREATE TABLE `attendance_companions` (
	`id` text PRIMARY KEY NOT NULL,
	`attendance_id` text NOT NULL,
	`user_id` text,
	`name` text,
	FOREIGN KEY (`attendance_id`) REFERENCES `attendance_attendance_records`(`attendance_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `groups_users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "attendance_companions_user_or_name" CHECK(("attendance_companions"."user_id" IS NOT NULL AND "attendance_companions"."name" IS NULL) OR ("attendance_companions"."user_id" IS NULL AND "attendance_companions"."name" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX `attendance_companions_user_id` ON `attendance_companions` (`user_id`);--> statement-breakpoint
CREATE TABLE `attendance_concert_snapshots` (
	`attendance_id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`date` text NOT NULL,
	`venue_name` text NOT NULL,
	`artist_names` text NOT NULL,
	`artist_name_keys` text NOT NULL,
	`setlist` text NOT NULL,
	`taken_at` integer NOT NULL,
	FOREIGN KEY (`attendance_id`) REFERENCES `attendance_attendances`(`id`) ON UPDATE no action ON DELETE cascade
);
