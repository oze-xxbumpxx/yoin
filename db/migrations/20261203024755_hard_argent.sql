CREATE TABLE `catalog_artists` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`color` text NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `groups_groups`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "catalog_artists_color" CHECK("catalog_artists"."color" IN (
    '#C2185B', '#1565C0', '#2E7D32', '#6A1B9A', '#E65100', '#00838F',
    '#AD1457', '#283593', '#558B2F', '#4527A0', '#BF360C', '#00695C'
  ))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `catalog_artists_group_id_id` ON `catalog_artists` (`group_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `catalog_artists_group_name_key` ON `catalog_artists` (`group_id`,`name_key`);--> statement-breakpoint
CREATE TABLE `catalog_concert_artists` (
	`concert_id` text NOT NULL,
	`artist_id` text NOT NULL,
	`position` integer NOT NULL,
	PRIMARY KEY(`concert_id`, `artist_id`),
	FOREIGN KEY (`concert_id`) REFERENCES `catalog_concerts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`artist_id`) REFERENCES `catalog_artists`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "catalog_concert_artists_position" CHECK("catalog_concert_artists"."position" > 0)
);
--> statement-breakpoint
CREATE TABLE `catalog_concerts` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`tour_id` text,
	`venue_id` text NOT NULL,
	`title` text,
	`date` text NOT NULL,
	`doors_open_at` text,
	`starts_at` text,
	`official_url` text,
	FOREIGN KEY (`group_id`) REFERENCES `groups_groups`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`group_id`,`tour_id`) REFERENCES `catalog_tours`(`group_id`,`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`group_id`,`venue_id`) REFERENCES `catalog_venues`(`group_id`,`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "catalog_concerts_title_or_tour" CHECK("catalog_concerts"."tour_id" IS NOT NULL OR "catalog_concerts"."title" IS NOT NULL),
	CONSTRAINT "catalog_concerts_date" CHECK("catalog_concerts"."date" GLOB '????-??-??'),
	CONSTRAINT "catalog_concerts_doors_open_at" CHECK("catalog_concerts"."doors_open_at" IS NULL OR "catalog_concerts"."doors_open_at" GLOB '??:??'),
	CONSTRAINT "catalog_concerts_starts_at" CHECK("catalog_concerts"."starts_at" IS NULL OR "catalog_concerts"."starts_at" GLOB '??:??')
);
--> statement-breakpoint
CREATE TABLE `catalog_drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`created_by` text NOT NULL,
	`source` text NOT NULL,
	`payload` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `groups_groups`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`created_by`) REFERENCES `groups_users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "catalog_drafts_source" CHECK("catalog_drafts"."source" IN ('manual', 'autofill'))
);
--> statement-breakpoint
CREATE TABLE `catalog_tours` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`name` text NOT NULL,
	`merch_sales_info` text,
	`official_url` text,
	FOREIGN KEY (`group_id`) REFERENCES `groups_groups`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `catalog_tours_group_id_id` ON `catalog_tours` (`group_id`,`id`);--> statement-breakpoint
CREATE TABLE `catalog_venues` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`name` text NOT NULL,
	`nearest_station` text,
	`memo` text,
	FOREIGN KEY (`group_id`) REFERENCES `groups_groups`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `catalog_venues_group_id_id` ON `catalog_venues` (`group_id`,`id`);