CREATE TABLE `auto_schedule_configs` (
	`store_id` integer PRIMARY KEY NOT NULL,
	`config` text NOT NULL,
	`updated_by` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `shifts` ADD `source` text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `availability` text;--> statement-breakpoint
ALTER TABLE `users` ADD `preferences` text;