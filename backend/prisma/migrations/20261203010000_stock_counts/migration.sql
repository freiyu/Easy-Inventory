-- CreateTable
CREATE TABLE `stock_counts` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `count_number` VARCHAR(30) NOT NULL,
    `status` VARCHAR(20) NOT NULL,
    `open_guard` BOOLEAN NULL,
    `scope` VARCHAR(20) NOT NULL,
    `scope_label` VARCHAR(200) NOT NULL,
    `created_by` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `closed_by` INTEGER NULL,
    `closed_at` DATETIME(3) NULL,
    `transaction_id` INTEGER NULL,

    UNIQUE INDEX `stock_counts_count_number_key`(`count_number`),
    UNIQUE INDEX `stock_counts_open_guard_key`(`open_guard`),
    UNIQUE INDEX `stock_counts_transaction_id_key`(`transaction_id`),
    INDEX `stock_counts_created_by_idx`(`created_by`),
    INDEX `stock_counts_closed_by_idx`(`closed_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `stock_count_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `count_id` INTEGER NOT NULL,
    `item_id` INTEGER NOT NULL,
    `system_stock` INTEGER NULL,
    `counted` INTEGER NULL,
    `counted_at` DATETIME(3) NULL,

    INDEX `stock_count_items_item_id_idx`(`item_id`),
    UNIQUE INDEX `stock_count_items_count_id_item_id_key`(`count_id`, `item_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `stock_counts` ADD CONSTRAINT `stock_counts_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stock_counts` ADD CONSTRAINT `stock_counts_closed_by_fkey` FOREIGN KEY (`closed_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stock_counts` ADD CONSTRAINT `stock_counts_transaction_id_fkey` FOREIGN KEY (`transaction_id`) REFERENCES `stock_transactions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stock_count_items` ADD CONSTRAINT `stock_count_items_count_id_fkey` FOREIGN KEY (`count_id`) REFERENCES `stock_counts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stock_count_items` ADD CONSTRAINT `stock_count_items_item_id_fkey` FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `stock_count_items` ADD CONSTRAINT `stock_count_items_counted_not_negative` CHECK (`counted` >= 0);
