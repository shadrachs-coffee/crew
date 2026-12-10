CREATE TABLE `schedule_notices` (
	`store_id` integer NOT NULL,
	`week_start` text NOT NULL,
	`kind` text NOT NULL,
	`at` integer NOT NULL,
	PRIMARY KEY(`store_id`, `week_start`, `kind`),
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `weeks` ADD `first_published_at` integer;--> statement-breakpoint
ALTER TABLE `weeks` ADD `first_published_by` integer REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `weeks` ADD `publish_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `weeks` ADD `edit_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `weeks` ADD `build_minutes` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `weeks` ADD `last_edit_at` integer;--> statement-breakpoint
-- Backfill from the audit log: the first publish (time and who) and how many times each week was published.
UPDATE `weeks` SET
  `first_published_at` = COALESCE((SELECT MIN(a.at) FROM audit_log a WHERE a.action = 'publish' AND a.entity = 'week' AND a.entity_id = weeks.store_id || ':' || weeks.week_start), weeks.published_at),
  `first_published_by` = (SELECT a.actor_id FROM audit_log a WHERE a.action = 'publish' AND a.entity = 'week' AND a.entity_id = weeks.store_id || ':' || weeks.week_start ORDER BY a.at LIMIT 1),
  `publish_count` = MAX(1, (SELECT COUNT(*) FROM audit_log a WHERE a.action = 'publish' AND a.entity = 'week' AND a.entity_id = weeks.store_id || ':' || weeks.week_start))
WHERE `status` = 'published';
