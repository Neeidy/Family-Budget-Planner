CREATE TABLE `transactions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`familyId` varchar(64) NOT NULL,
	`source` enum('erste','mail','advanzia') NOT NULL,
	`externalRef` varchar(128) NOT NULL,
	`date` date NOT NULL,
	`amount` decimal(12,2) NOT NULL,
	`currency` varchar(3) NOT NULL,
	`counterparty` varchar(255) NOT NULL,
	`description` text NOT NULL,
	`category` varchar(64),
	`paymentStatus` varchar(32),
	`orderNo` varchar(64),
	`matchedId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `transactions_id` PRIMARY KEY(`id`),
	CONSTRAINT `transactions_family_source_ref_uq` UNIQUE(`familyId`,`source`,`externalRef`)
);
--> statement-breakpoint
CREATE INDEX `transactions_family_date_idx` ON `transactions` (`familyId`,`date`);