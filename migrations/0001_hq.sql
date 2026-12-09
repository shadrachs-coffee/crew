CREATE TABLE `day_notes` (
	`user_id` integer NOT NULL,
	`date` text NOT NULL,
	`note` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `date`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `punches` ADD `lat` real;--> statement-breakpoint
ALTER TABLE `punches` ADD `lon` real;--> statement-breakpoint
ALTER TABLE `stores` ADD `kind` text DEFAULT 'store' NOT NULL;--> statement-breakpoint
INSERT INTO `stores` (`name`, `address`, `phone`, `timezone`, `weekday_open`, `weekday_close`, `saturday_open`, `saturday_close`, `active`, `kind`)
SELECT 'Headquarters', 'Jonesboro, AR', NULL, 'America/Chicago', 0, 1440, 0, 1440, 1, 'hq'
WHERE NOT EXISTS (SELECT 1 FROM `stores` WHERE `kind` = 'hq');
--> statement-breakpoint
UPDATE `users` SET `store_id` = (SELECT `id` FROM `stores` WHERE `kind` = 'hq' LIMIT 1) WHERE `access` = 'admin' AND `store_id` IS NULL;
--> statement-breakpoint
INSERT INTO `settings` (`key`, `value`)
SELECT 'hq', json_object('timesheetApproverId', `id`) FROM `users` WHERE `first_name` = 'Corey' AND `last_name` = 'Smith' AND `access` = 'admin' LIMIT 1
ON CONFLICT(`key`) DO NOTHING;
