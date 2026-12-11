CREATE TABLE `promo_stores` (
	`promo_id` integer NOT NULL,
	`store_id` integer NOT NULL,
	PRIMARY KEY(`promo_id`, `store_id`),
	FOREIGN KEY (`promo_id`) REFERENCES `promos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `promo_stores_store` ON `promo_stores` (`store_id`);--> statement-breakpoint
CREATE TABLE `promos` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`details` text NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`rush_start_min` integer,
	`rush_end_min` integer,
	`extra_staff` integer,
	`created_by` integer,
	`created_at` integer NOT NULL,
	`updated_by` integer,
	`updated_at` integer,
	`deleted_by` integer,
	`deleted_at` integer,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`deleted_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `promos_dates` ON `promos` (`end_date`,`start_date`);