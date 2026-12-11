CREATE TABLE `admin_time` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`store_id` integer NOT NULL,
	`date` text NOT NULL,
	`in_at` integer NOT NULL,
	`out_at` integer,
	`note` text NOT NULL,
	`live` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `admin_time_user_date` ON `admin_time` (`user_id`,`date`);--> statement-breakpoint
CREATE INDEX `admin_time_store_date` ON `admin_time` (`store_id`,`date`);--> statement-breakpoint
CREATE TABLE `admin_time_weeks` (
	`user_id` integer NOT NULL,
	`week_start` text NOT NULL,
	`approved_by` integer NOT NULL,
	`approved_at` integer NOT NULL,
	`minutes` integer NOT NULL,
	PRIMARY KEY(`user_id`, `week_start`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`approved_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
