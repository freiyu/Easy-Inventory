-- CreateTable
CREATE TABLE `loan_returns` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `loan_id` INTEGER NOT NULL,
    `return_date` DATE NOT NULL,
    `received_by` INTEGER NULL,
    `notes` TEXT NOT NULL,
    `client_request_id` VARCHAR(64) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `loan_returns_loan_id_client_request_id_key`(`loan_id`, `client_request_id`),
    INDEX `loan_returns_received_by_idx`(`received_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `loan_return_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `return_id` INTEGER NOT NULL,
    `loan_item_id` INTEGER NOT NULL,
    `good_qty` INTEGER NOT NULL,
    `damaged_qty` INTEGER NOT NULL,
    `lost_qty` INTEGER NOT NULL,

    INDEX `loan_return_items_return_id_idx`(`return_id`),
    INDEX `loan_return_items_loan_item_id_idx`(`loan_item_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `loan_returns` ADD CONSTRAINT `loan_returns_loan_id_fkey` FOREIGN KEY (`loan_id`) REFERENCES `loans`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `loan_returns` ADD CONSTRAINT `loan_returns_received_by_fkey` FOREIGN KEY (`received_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `loan_return_items` ADD CONSTRAINT `loan_return_items_return_id_fkey` FOREIGN KEY (`return_id`) REFERENCES `loan_returns`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `loan_return_items` ADD CONSTRAINT `loan_return_items_loan_item_id_fkey` FOREIGN KEY (`loan_item_id`) REFERENCES `loan_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `loan_return_items` ADD CONSTRAINT `loan_return_items_not_negative` CHECK (`good_qty` >= 0 AND `damaged_qty` >= 0 AND `lost_qty` >= 0);

-- Loans completed before 1.3 were returned in full: one all-good return each.
INSERT INTO `loan_returns` (`loan_id`, `return_date`, `received_by`, `notes`, `created_at`)
SELECT `id`, COALESCE(`returned_at`, DATE(`updated_at`)), `received_by`, `return_notes`, `updated_at` FROM `loans` WHERE `status` = 'Completed';

INSERT INTO `loan_return_items` (`return_id`, `loan_item_id`, `good_qty`, `damaged_qty`, `lost_qty`)
SELECT r.`id`, i.`id`, i.`quantity`, 0, 0 FROM `loan_returns` r JOIN `loan_items` i ON i.`loan_id` = r.`loan_id`;
