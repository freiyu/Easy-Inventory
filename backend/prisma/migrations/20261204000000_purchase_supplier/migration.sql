-- AlterTable
ALTER TABLE `purchase_requests` ADD COLUMN `supplier_id` INTEGER NULL;

-- CreateIndex
CREATE INDEX `purchase_requests_supplier_id_idx` ON `purchase_requests`(`supplier_id`);

-- AddForeignKey
ALTER TABLE `purchase_requests` ADD CONSTRAINT `purchase_requests_supplier_id_fkey` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

