CREATE TABLE `chat_messages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`rut` text NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`payload` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `document_chunks` (
	`workspace_id` text NOT NULL,
	`document_id` text NOT NULL,
	`chunk_id` text NOT NULL,
	`document_name` text NOT NULL,
	`page` integer NOT NULL,
	`page_end` integer,
	`chunk_index` integer NOT NULL,
	`text` text NOT NULL,
	`embedding` text,
	PRIMARY KEY(`workspace_id`, `document_id`, `chunk_id`)
);
--> statement-breakpoint
CREATE TABLE `documents` (
	`workspace_id` text NOT NULL,
	`id` text NOT NULL,
	`name` text NOT NULL,
	`part_id` text,
	`size_bytes` integer NOT NULL,
	`pages` integer NOT NULL,
	`characters` integer NOT NULL,
	`chunk_count` integer NOT NULL,
	`created_at` integer NOT NULL,
	`embedding_provider` text,
	`embedding_model` text,
	`embedding_dimension` integer,
	`workspace_touched_at` integer NOT NULL,
	PRIMARY KEY(`workspace_id`, `id`)
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`token_id` text PRIMARY KEY NOT NULL,
	`rut` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `students` (
	`rut` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text,
	`active` integer DEFAULT true NOT NULL,
	`pin_hash` text,
	`pin_salt` text,
	`created_at` integer NOT NULL
);
