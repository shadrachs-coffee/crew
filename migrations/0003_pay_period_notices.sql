CREATE TABLE `pay_period_notices` (
	`payday` text NOT NULL,
	`store_id` integer NOT NULL,
	`kind` text NOT NULL,
	`detail` text,
	`at` integer NOT NULL,
	PRIMARY KEY(`payday`, `store_id`, `kind`),
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE no action
);
