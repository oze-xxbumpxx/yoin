CREATE TABLE `notification_reminders` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`dedupe_key` text NOT NULL,
	`send_at` integer NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`retry_at` integer,
	`recover_until` integer NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`url` text,
	`status` text NOT NULL,
	`claimed_at` integer,
	`sent_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `groups_users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "notification_reminders_attempts" CHECK("notification_reminders"."attempts" BETWEEN 0 AND 4),
	CONSTRAINT "notification_reminders_retry_status" CHECK("notification_reminders"."retry_at" IS NULL OR "notification_reminders"."status" = 'sending'),
	CONSTRAINT "notification_reminders_status" CHECK("notification_reminders"."status" IN ('scheduled', 'sending', 'sent', 'canceled', 'held'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notification_reminders_dedupe_key_unique` ON `notification_reminders` (`dedupe_key`);--> statement-breakpoint
CREATE INDEX `notification_reminders_status_send_at` ON `notification_reminders` (`status`,`send_at`);--> statement-breakpoint
CREATE TABLE `ticket_ticket_applications` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`concert_id` text NOT NULL,
	`applicant_user_id` text NOT NULL,
	`sale_name` text,
	`quantity` integer NOT NULL,
	`pickup_method` text NOT NULL,
	`status` text NOT NULL,
	`result_announced_at` integer,
	`payment_deadline` integer,
	`pickup_starts_at` integer,
	`seat_or_entry_number` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `groups_groups`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`concert_id`) REFERENCES `catalog_concerts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`applicant_user_id`) REFERENCES `groups_users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "ticket_applications_quantity" CHECK("ticket_ticket_applications"."quantity" BETWEEN 1 AND 99),
	CONSTRAINT "ticket_applications_pickup_method" CHECK("ticket_ticket_applications"."pickup_method" IN ('convenience', 'smart')),
	CONSTRAINT "ticket_applications_status" CHECK("ticket_ticket_applications"."status" IN ('applied', 'won', 'lost', 'paid', 'picked_up'))
);
