CREATE TABLE `merch_buyers` (
	`merch_list_id` text NOT NULL,
	`merch_item_id` text NOT NULL,
	`user_id` text NOT NULL,
	`purchase_status` text,
	PRIMARY KEY(`merch_list_id`, `merch_item_id`),
	FOREIGN KEY (`merch_list_id`) REFERENCES `merch_lists`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`merch_item_id`) REFERENCES `merch_items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `groups_users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "merch_buyers_purchase_status" CHECK("merch_buyers"."purchase_status" IS NULL OR "merch_buyers"."purchase_status" IN ('bought', 'sold_out'))
);
--> statement-breakpoint
CREATE INDEX `merch_buyers_user_id` ON `merch_buyers` (`user_id`);--> statement-breakpoint
CREATE TABLE `merch_drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`created_by` text NOT NULL,
	`source` text NOT NULL,
	`payload` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `groups_groups`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`created_by`) REFERENCES `groups_users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "merch_drafts_source" CHECK("merch_drafts"."source" IN ('manual', 'autofill'))
);
--> statement-breakpoint
CREATE TABLE `merch_image_confirmations` (
	`object_key` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`user_id` text NOT NULL,
	`joined_at` integer NOT NULL,
	`started_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `merch_image_confirmations_started_at` ON `merch_image_confirmations` (`started_at`);--> statement-breakpoint
CREATE TABLE `merch_items` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`tour_id` text,
	`concert_id` text,
	`name` text NOT NULL,
	`price` integer,
	`image_key` text,
	`position` integer NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `groups_groups`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`tour_id`) REFERENCES `catalog_tours`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`concert_id`) REFERENCES `catalog_concerts`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "merch_items_exactly_one_owner" CHECK(("merch_items"."tour_id" IS NOT NULL AND "merch_items"."concert_id" IS NULL) OR ("merch_items"."tour_id" IS NULL AND "merch_items"."concert_id" IS NOT NULL)),
	CONSTRAINT "merch_items_name" CHECK(length("merch_items"."name") BETWEEN 1 AND 200),
	CONSTRAINT "merch_items_price" CHECK("merch_items"."price" IS NULL OR "merch_items"."price" BETWEEN 0 AND 999999),
	CONSTRAINT "merch_items_position" CHECK("merch_items"."position" > 0)
);
--> statement-breakpoint
CREATE INDEX `merch_items_tour_id` ON `merch_items` (`tour_id`);--> statement-breakpoint
CREATE INDEX `merch_items_concert_id` ON `merch_items` (`concert_id`);--> statement-breakpoint
CREATE TABLE `merch_lists` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`concert_id` text NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `groups_groups`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`concert_id`) REFERENCES `catalog_concerts`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `merch_lists_concert_id` ON `merch_lists` (`concert_id`);--> statement-breakpoint
CREATE TABLE `merch_object_deletions` (
	`object_key` text PRIMARY KEY NOT NULL,
	`requested_at` integer NOT NULL,
	`attempts` integer NOT NULL,
	CONSTRAINT "merch_object_deletions_attempts" CHECK("merch_object_deletions"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE `merch_prefix_sweeps` (
	`prefix` text PRIMARY KEY NOT NULL,
	`sweep_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `merch_r2_usage` (
	`month` text PRIMARY KEY NOT NULL,
	`class_a` integer NOT NULL,
	`class_b` integer NOT NULL,
	CONSTRAINT "merch_r2_usage_month" CHECK("merch_r2_usage"."month" GLOB '????-??'),
	CONSTRAINT "merch_r2_usage_class_a" CHECK("merch_r2_usage"."class_a" >= 0),
	CONSTRAINT "merch_r2_usage_class_b" CHECK("merch_r2_usage"."class_b" >= 0)
);
--> statement-breakpoint
CREATE TABLE `merch_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`merch_list_id` text NOT NULL,
	`merch_item_id` text NOT NULL,
	`requested_by` text NOT NULL,
	`quantity` integer NOT NULL,
	FOREIGN KEY (`merch_list_id`) REFERENCES `merch_lists`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`merch_item_id`) REFERENCES `merch_items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`requested_by`) REFERENCES `groups_users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "merch_requests_quantity" CHECK("merch_requests"."quantity" BETWEEN 1 AND 99)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `merch_requests_list_item_requester` ON `merch_requests` (`merch_list_id`,`merch_item_id`,`requested_by`);--> statement-breakpoint
CREATE INDEX `merch_requests_requested_by` ON `merch_requests` (`requested_by`);--> statement-breakpoint
CREATE TABLE `merch_upload_grants` (
	`object_key` text PRIMARY KEY NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `merch_upload_grants_expires_at` ON `merch_upload_grants` (`expires_at`);