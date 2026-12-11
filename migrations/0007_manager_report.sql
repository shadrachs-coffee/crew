CREATE TABLE `role_changes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`store_id` integer,
	`from_role` text,
	`to_role` text,
	`date` text NOT NULL,
	`created_by` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `role_changes_user` ON `role_changes` (`user_id`);--> statement-breakpoint
CREATE INDEX `role_changes_store_date` ON `role_changes` (`store_id`,`date`);--> statement-breakpoint
CREATE TABLE `store_managers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`store_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `store_managers_store` ON `store_managers` (`store_id`);--> statement-breakpoint
ALTER TABLE `users` ADD `left_date` text;--> statement-breakpoint
ALTER TABLE `users` ADD `left_reason` text;--> statement-breakpoint
ALTER TABLE `users` ADD `left_note` text;--> statement-breakpoint
-- Backfill: role changes from approved raise / promotion requests.
INSERT INTO `role_changes` (`user_id`, `store_id`, `from_role`, `to_role`, `date`, `created_by`, `created_at`)
SELECT `user_id`, `store_id`, `from_role`, `to_role`, date(`decided_at` / 1000, 'unixepoch'), `decided_by`, `decided_at`
FROM `raise_requests` WHERE `status` = 'approved' AND `decided_at` IS NOT NULL AND `to_role` IS NOT NULL AND `from_role` IS NOT `to_role`;--> statement-breakpoint
-- Backfill: current store managers, starting from their hire date (the best date on record).
INSERT INTO `store_managers` (`store_id`, `user_id`, `start_date`, `end_date`)
SELECT `store_id`, `id`, coalesce(`hire_date`, date(`created_at` / 1000, 'unixepoch')), NULL
FROM `users` WHERE `access` = 'manager' AND `active` = 1 AND `store_id` IS NOT NULL;--> statement-breakpoint
-- Backfill: last day for people already deactivated, from the audit log (reason unknown).
UPDATE `users` SET `left_date` = (
  SELECT date(max(`at`) / 1000, 'unixepoch') FROM `audit_log`
  WHERE `entity` = 'user' AND `entity_id` = CAST(`users`.`id` AS text) AND json_extract(`after`, '$.active') IN (0, json('false'))
) WHERE `active` = 0;
