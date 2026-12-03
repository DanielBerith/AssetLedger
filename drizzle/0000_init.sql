CREATE TABLE `asset_categories` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`method` text NOT NULL,
	`life_months` integer NOT NULL,
	`is_active` integer NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_asset_categories_code` ON `asset_categories` (`code`);--> statement-breakpoint
CREATE TABLE `assets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`number` text NOT NULL,
	`description` text NOT NULL,
	`category_id` integer NOT NULL,
	`cost` real NOT NULL,
	`purchase_date` text NOT NULL,
	`residual_value` real NOT NULL,
	`method` text NOT NULL,
	`life_months` integer NOT NULL,
	`registered_in` text NOT NULL,
	`status` text NOT NULL,
	`accumulated` real NOT NULL,
	`posted_through` text,
	`disposed_on` text,
	`disposal_kind` text,
	`proceeds` real,
	`gain_or_loss` real,
	`disposal_reason` text,
	`disposed_by` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `asset_categories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_assets_number` ON `assets` (`number`);--> statement-breakpoint
CREATE INDEX `ix_assets_category` ON `assets` (`category_id`);--> statement-breakpoint
CREATE INDEX `ix_assets_status_posted` ON `assets` (`status`,`posted_through`);--> statement-breakpoint
CREATE TABLE `audit_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`action` text NOT NULL,
	`summary` text NOT NULL,
	`changes` text NOT NULL,
	`actor` text NOT NULL,
	`occurred_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ix_audit_entries_entity` ON `audit_entries` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `ix_audit_entries_occurred_at` ON `audit_entries` (`occurred_at`);--> statement-breakpoint
CREATE TABLE `depreciation_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`asset_id` integer NOT NULL,
	`month` text NOT NULL,
	`kind` text NOT NULL,
	`amount` real NOT NULL,
	`catch_up` real NOT NULL,
	`opening_value` real NOT NULL,
	`book_value` real NOT NULL,
	`posted_by` text NOT NULL,
	`posted_at` text NOT NULL,
	FOREIGN KEY (`asset_id`) REFERENCES `assets`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_depreciation_entries_asset_month` ON `depreciation_entries` (`asset_id`,`month`);--> statement-breakpoint
CREATE INDEX `ix_depreciation_entries_month` ON `depreciation_entries` (`month`);--> statement-breakpoint
CREATE TABLE `depreciation_periods` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`month` text NOT NULL,
	`status` text NOT NULL,
	`runs` integer NOT NULL,
	`last_run_at` text NOT NULL,
	`last_run_by` text NOT NULL,
	`locked_at` text,
	`locked_by` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_depreciation_periods_month` ON `depreciation_periods` (`month`);