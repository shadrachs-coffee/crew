CREATE TABLE `store_alerts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`store_id` integer NOT NULL,
	`kind` text NOT NULL,
	`text` text NOT NULL,
	`related_date` text,
	`created_by` integer,
	`created_at` integer NOT NULL,
	`acknowledged_by` integer,
	`acknowledged_at` integer,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`acknowledged_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `store_alerts_store` ON `store_alerts` (`store_id`,`acknowledged_at`);--> statement-breakpoint
CREATE TABLE `store_exception_stores` (
	`exception_id` integer NOT NULL,
	`store_id` integer NOT NULL,
	PRIMARY KEY(`exception_id`, `store_id`),
	FOREIGN KEY (`exception_id`) REFERENCES `store_exceptions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `store_exception_stores_store` ON `store_exception_stores` (`store_id`);--> statement-breakpoint
CREATE TABLE `store_exceptions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`open_min` integer,
	`close_min` integer,
	`note` text,
	`created_by` integer,
	`created_at` integer NOT NULL,
	`deleted_by` integer,
	`deleted_at` integer,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`deleted_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `store_exceptions_dates` ON `store_exceptions` (`end_date`,`start_date`);--> statement-breakpoint
CREATE TABLE `store_hours` (
	`store_id` integer NOT NULL,
	`weekday` integer NOT NULL,
	`is_open` integer DEFAULT true NOT NULL,
	`open_min` integer NOT NULL,
	`close_min` integer NOT NULL,
	PRIMARY KEY(`store_id`, `weekday`),
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
-- Copy each store's current hours into store_hours: Mon–Fri from weekday_*, Saturday from saturday_*.
INSERT INTO `store_hours` (`store_id`, `weekday`, `is_open`, `open_min`, `close_min`) SELECT `id`, 0, 1, `weekday_open`, `weekday_close` FROM `stores` WHERE `kind` = 'store';
--> statement-breakpoint
INSERT INTO `store_hours` (`store_id`, `weekday`, `is_open`, `open_min`, `close_min`) SELECT `id`, 1, 1, `weekday_open`, `weekday_close` FROM `stores` WHERE `kind` = 'store';
--> statement-breakpoint
INSERT INTO `store_hours` (`store_id`, `weekday`, `is_open`, `open_min`, `close_min`) SELECT `id`, 2, 1, `weekday_open`, `weekday_close` FROM `stores` WHERE `kind` = 'store';
--> statement-breakpoint
INSERT INTO `store_hours` (`store_id`, `weekday`, `is_open`, `open_min`, `close_min`) SELECT `id`, 3, 1, `weekday_open`, `weekday_close` FROM `stores` WHERE `kind` = 'store';
--> statement-breakpoint
INSERT INTO `store_hours` (`store_id`, `weekday`, `is_open`, `open_min`, `close_min`) SELECT `id`, 4, 1, `weekday_open`, `weekday_close` FROM `stores` WHERE `kind` = 'store';
--> statement-breakpoint
INSERT INTO `store_hours` (`store_id`, `weekday`, `is_open`, `open_min`, `close_min`) SELECT `id`, 5, 1, `saturday_open`, `saturday_close` FROM `stores` WHERE `kind` = 'store';
--> statement-breakpoint
-- Shift limits around store hours: 60 minutes each side (decided Dec 10, 2026; past it is a warning).
UPDATE `settings` SET `value` = json_set(`value`, '$.minutesBeforeOpen', 60) WHERE `key` = 'scheduling' AND json_extract(`value`, '$.minutesBeforeOpen') IS NULL;
--> statement-breakpoint
UPDATE `settings` SET `value` = json_set(`value`, '$.minutesAfterClose', 60) WHERE `key` = 'scheduling' AND json_extract(`value`, '$.minutesAfterClose') IS NULL;
