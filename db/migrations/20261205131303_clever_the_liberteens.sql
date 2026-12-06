CREATE TABLE `notification_push_subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`endpoint` text NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`label` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_failed_at` integer,
	`expires_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `groups_users`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notification_push_subscriptions_endpoint_unique` ON `notification_push_subscriptions` (`endpoint`);--> statement-breakpoint
CREATE TABLE `notification_reminder_deliveries` (
	`reminder_id` text NOT NULL,
	`push_subscription_id` text NOT NULL,
	`attempt_no` integer NOT NULL,
	`status` text NOT NULL,
	`attempted_at` integer NOT NULL,
	PRIMARY KEY(`reminder_id`, `push_subscription_id`),
	FOREIGN KEY (`reminder_id`) REFERENCES `notification_reminders`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`push_subscription_id`) REFERENCES `notification_push_subscriptions`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "notification_reminder_deliveries_attempt_no" CHECK("notification_reminder_deliveries"."attempt_no" BETWEEN 1 AND 4),
	CONSTRAINT "notification_reminder_deliveries_status" CHECK("notification_reminder_deliveries"."status" IN ('sent', 'failed', 'gone'))
);
