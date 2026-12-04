-- AlterTable
ALTER TABLE `items` ADD COLUMN `serialized` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `serialized_after` INTEGER NULL;

-- CreateTable
CREATE TABLE `assets` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `item_id` INTEGER NOT NULL,
    `serial` VARCHAR(64) NOT NULL,
    `status` VARCHAR(10) NOT NULL,
    `loan_item_id` INTEGER NULL,
    `purchase_date` DATE NULL,
    `warranty_end` DATE NULL,
    `notes` TEXT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `assets_loan_item_id_idx`(`loan_item_id`),
    UNIQUE INDEX `assets_item_id_serial_key`(`item_id`, `serial`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `asset_moves` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `asset_id` INTEGER NOT NULL,
    `transaction_id` INTEGER NULL,
    `loan_return_id` INTEGER NULL,
    `from_status` VARCHAR(10) NOT NULL DEFAULT '',
    `to_status` VARCHAR(10) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `asset_moves_asset_id_idx`(`asset_id`),
    INDEX `asset_moves_transaction_id_idx`(`transaction_id`),
    INDEX `asset_moves_loan_return_id_idx`(`loan_return_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `assets` ADD CONSTRAINT `assets_item_id_fkey` FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `assets` ADD CONSTRAINT `assets_loan_item_id_fkey` FOREIGN KEY (`loan_item_id`) REFERENCES `loan_items`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `asset_moves` ADD CONSTRAINT `asset_moves_asset_id_fkey` FOREIGN KEY (`asset_id`) REFERENCES `assets`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `asset_moves` ADD CONSTRAINT `asset_moves_transaction_id_fkey` FOREIGN KEY (`transaction_id`) REFERENCES `stock_transactions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `asset_moves` ADD CONSTRAINT `asset_moves_loan_return_id_fkey` FOREIGN KEY (`loan_return_id`) REFERENCES `loan_returns`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

