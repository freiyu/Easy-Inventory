-- AlterTable
ALTER TABLE `stock_counts` ADD COLUMN `name` VARCHAR(100) NOT NULL DEFAULT '';
UPDATE `stock_counts` SET `name` = `count_number`;
ALTER TABLE `stock_counts` ALTER COLUMN `name` DROP DEFAULT;

-- CreateTable
CREATE TABLE `stock_count_saves` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `count_id` INTEGER NOT NULL,
    `saved_by` INTEGER NULL,
    `saved_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `transaction_id` INTEGER NULL,

    UNIQUE INDEX `stock_count_saves_transaction_id_key`(`transaction_id`),
    INDEX `stock_count_saves_count_id_idx`(`count_id`),
    INDEX `stock_count_saves_saved_by_idx`(`saved_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `stock_count_save_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `save_id` INTEGER NOT NULL,
    `item_id` INTEGER NOT NULL,
    `system_stock` INTEGER NOT NULL,
    `counted` INTEGER NOT NULL,

    INDEX `stock_count_save_items_save_id_idx`(`save_id`),
    INDEX `stock_count_save_items_item_id_idx`(`item_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `stock_count_saves` ADD CONSTRAINT `stock_count_saves_count_id_fkey` FOREIGN KEY (`count_id`) REFERENCES `stock_counts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stock_count_saves` ADD CONSTRAINT `stock_count_saves_saved_by_fkey` FOREIGN KEY (`saved_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stock_count_saves` ADD CONSTRAINT `stock_count_saves_transaction_id_fkey` FOREIGN KEY (`transaction_id`) REFERENCES `stock_transactions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stock_count_save_items` ADD CONSTRAINT `stock_count_save_items_save_id_fkey` FOREIGN KEY (`save_id`) REFERENCES `stock_count_saves`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stock_count_save_items` ADD CONSTRAINT `stock_count_save_items_item_id_fkey` FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- The first design kept one session that was approved or cancelled. Its number becomes the name, an approved session's
-- result becomes its first save, and only the session still open keeps what was typed.
INSERT INTO `stock_count_saves` (`count_id`, `saved_by`, `saved_at`, `transaction_id`)
SELECT `id`, `closed_by`, COALESCE(`closed_at`, `created_at`), `transaction_id` FROM `stock_counts` WHERE `status` = 'Approved';

INSERT INTO `stock_count_save_items` (`save_id`, `item_id`, `system_stock`, `counted`)
SELECT s.`id`, i.`item_id`, i.`system_stock`, i.`counted` FROM `stock_count_saves` s
JOIN `stock_count_items` i ON i.`count_id` = s.`count_id` WHERE i.`counted` IS NOT NULL;

UPDATE `stock_count_items` i JOIN `stock_counts` c ON c.`id` = i.`count_id`
SET i.`counted` = NULL, i.`system_stock` = NULL, i.`counted_at` = NULL WHERE c.`status` <> 'Open';

-- DropForeignKey
ALTER TABLE `stock_counts` DROP FOREIGN KEY `stock_counts_closed_by_fkey`;

-- DropForeignKey
ALTER TABLE `stock_counts` DROP FOREIGN KEY `stock_counts_transaction_id_fkey`;

-- DropIndex
DROP INDEX `stock_counts_closed_by_idx` ON `stock_counts`;

-- DropIndex
DROP INDEX `stock_counts_open_guard_key` ON `stock_counts`;

-- DropIndex
DROP INDEX `stock_counts_transaction_id_key` ON `stock_counts`;

-- AlterTable
ALTER TABLE `stock_counts` DROP COLUMN `closed_at`,
    DROP COLUMN `closed_by`,
    DROP COLUMN `open_guard`,
    DROP COLUMN `scope`,
    DROP COLUMN `scope_label`,
    DROP COLUMN `status`,
    DROP COLUMN `transaction_id`;

