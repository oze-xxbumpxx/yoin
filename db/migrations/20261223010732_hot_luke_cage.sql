CREATE TABLE `ticket_distributions` (
	`ticket_application_id` text NOT NULL,
	`seq` integer NOT NULL,
	`user_id` text,
	`guest_name` text,
	`distributed_at` integer,
	PRIMARY KEY(`ticket_application_id`, `seq`),
	FOREIGN KEY (`ticket_application_id`) REFERENCES `ticket_ticket_applications`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `groups_users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "ticket_distributions_seq" CHECK("ticket_distributions"."seq" BETWEEN 1 AND 99),
	CONSTRAINT "ticket_distributions_recipient" CHECK(NOT ("ticket_distributions"."user_id" IS NOT NULL AND "ticket_distributions"."guest_name" IS NOT NULL)),
	CONSTRAINT "ticket_distributions_guest_name" CHECK("ticket_distributions"."guest_name" IS NULL OR length(trim("ticket_distributions"."guest_name")) BETWEEN 1 AND 50),
	CONSTRAINT "ticket_distributions_not_empty" CHECK("ticket_distributions"."user_id" IS NOT NULL OR "ticket_distributions"."guest_name" IS NOT NULL OR "ticket_distributions"."distributed_at" IS NOT NULL)
);
