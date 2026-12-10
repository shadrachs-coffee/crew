-- Attendance (docs/attendance.md): no clock-in flags (clock_in_at becomes nullable), review fields, and the attendance record.
-- The flags table is rebuilt first, then the log table that points at it.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_attendance_flags` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`store_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`shift_id` integer,
	`date` text NOT NULL,
	`kind` text NOT NULL,
	`scheduled_at` integer NOT NULL,
	`clock_in_at` integer,
	`minutes_late` integer NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`disregard_reason` text,
	`disregard_note` text,
	`decided_by` integer,
	`decided_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
-- Copy only the columns the old table has; the new ones start empty.
INSERT INTO `__new_attendance_flags`("id", "store_id", "user_id", "date", "kind", "scheduled_at", "clock_in_at", "minutes_late", "status", "created_at") SELECT "id", "store_id", "user_id", "date", "kind", "scheduled_at", "clock_in_at", "minutes_late", "status", "created_at" FROM `attendance_flags`;--> statement-breakpoint
DROP TABLE `attendance_flags`;--> statement-breakpoint
ALTER TABLE `__new_attendance_flags` RENAME TO `attendance_flags`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `attendance_flags_unique` ON `attendance_flags` (`user_id`,`date`,`scheduled_at`);--> statement-breakpoint
CREATE INDEX `attendance_flags_user` ON `attendance_flags` (`user_id`,`date`);--> statement-breakpoint
CREATE INDEX `attendance_flags_store_status` ON `attendance_flags` (`store_id`,`status`);--> statement-breakpoint
CREATE TABLE `attendance_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`store_id` integer NOT NULL,
	`date` text NOT NULL,
	`kind` text NOT NULL,
	`text` text NOT NULL,
	`comment` text,
	`flag_id` integer,
	`created_by` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`flag_id`) REFERENCES `attendance_flags`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `attendance_log_user` ON `attendance_log` (`user_id`,`date`);--> statement-breakpoint
CREATE INDEX `attendance_log_store` ON `attendance_log` (`store_id`,`date`);
