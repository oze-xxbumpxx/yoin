CREATE TABLE `send_log` (
	`reminder_id` text NOT NULL,
	`push_subscription_id` text NOT NULL,
	`attempt_no` integer NOT NULL,
	`sent_at` integer NOT NULL,
	`send_at` integer NOT NULL,
	PRIMARY KEY(`reminder_id`, `push_subscription_id`, `attempt_no`),
	CONSTRAINT `send_log_attempt_no` CHECK(`attempt_no` BETWEEN 1 AND 4)
);
CREATE TABLE `control` (
	`id` integer PRIMARY KEY NOT NULL,
	`paused_at` integer,
	`reconciled_at` integer,
	CONSTRAINT `control_singleton` CHECK(`id` = 1)
);
