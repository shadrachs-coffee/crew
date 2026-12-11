ALTER TABLE `follow_ups` ADD `audience` text DEFAULT 'manager' NOT NULL;--> statement-breakpoint
ALTER TABLE `follow_ups` ADD `decision` text;--> statement-breakpoint
ALTER TABLE `follow_ups` ADD `raise_request_id` integer REFERENCES raise_requests(id);--> statement-breakpoint
ALTER TABLE `users` ADD `grade_since` text;--> statement-breakpoint
-- Same role and wage since: the latest of hire, last raise and last promotion.
UPDATE `users` SET `grade_since` = NULLIF(MAX(COALESCE(`hire_date`, ''), COALESCE(`last_raise_date`, ''), COALESCE((SELECT MAX(`date`) FROM `role_changes` WHERE `role_changes`.`user_id` = `users`.`id`), '')), '');
