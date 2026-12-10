-- Three admins (Robby, Dustin, Larry). Corey (accountant) and Caroline become Headquarters staff.
-- Nathan becomes the Regional Manager over every store and keeps Headquarters as his home for My week.
INSERT INTO `audit_log` (`actor_id`, `store_id`, `action`, `entity`, `entity_id`, `before`, `after`, `reason`, `at`)
SELECT NULL, `store_id`, 'update', 'user', CAST(`id` AS TEXT), json_object('access', `access`), json_object('access', 'crew'), 'Admins narrowed to three; Headquarters staff', CAST(strftime('%s','now') AS INTEGER) * 1000
FROM `users` WHERE `access` = 'admin' AND ((`first_name` = 'Corey' AND `last_name` = 'Smith') OR (`first_name` = 'Caroline' AND `last_name` = 'Hockle'));
--> statement-breakpoint
UPDATE `users` SET `access` = 'crew' WHERE `access` = 'admin' AND ((`first_name` = 'Corey' AND `last_name` = 'Smith') OR (`first_name` = 'Caroline' AND `last_name` = 'Hockle'));
--> statement-breakpoint
INSERT INTO `audit_log` (`actor_id`, `store_id`, `action`, `entity`, `entity_id`, `before`, `after`, `reason`, `at`)
SELECT NULL, `store_id`, 'update', 'user', CAST(`id` AS TEXT), json_object('access', `access`), json_object('access', 'regional', 'regionalStores', 'all'), 'Regional Manager for all stores', CAST(strftime('%s','now') AS INTEGER) * 1000
FROM `users` WHERE `access` = 'admin' AND `first_name` = 'Nathan' AND `last_name` = 'Maddox';
--> statement-breakpoint
UPDATE `users` SET `access` = 'regional' WHERE `access` = 'admin' AND `first_name` = 'Nathan' AND `last_name` = 'Maddox';
--> statement-breakpoint
INSERT OR IGNORE INTO `regional_stores` (`user_id`, `store_id`)
SELECT u.`id`, s.`id` FROM `users` u, `stores` s
WHERE u.`access` = 'regional' AND u.`first_name` = 'Nathan' AND u.`last_name` = 'Maddox' AND s.`kind` = 'store' AND s.`active` = 1;
