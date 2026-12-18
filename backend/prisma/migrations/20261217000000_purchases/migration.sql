ALTER TYPE "MovementType" ADD VALUE 'PURCHASE';
ALTER TYPE "MovementType" ADD VALUE 'PURCHASE_VOID';
ALTER TABLE "Supplier" ADD COLUMN "gstin" TEXT, ADD COLUMN "archivedAt" TIMESTAMP(3);
ALTER TABLE "InventoryMovement" ADD COLUMN "purchaseId" TEXT;
CREATE TABLE "Purchase" (
  "id" TEXT NOT NULL,
  "supplierId" TEXT NOT NULL,
  "reference" TEXT NOT NULL,
  "date" DATE NOT NULL,
  "requestKey" UUID NOT NULL,
  "requestHash" CHAR(64) NOT NULL,
  "subtotal" DECIMAL(26,2) NOT NULL,
  "discount" DECIMAL(26,2) NOT NULL,
  "tax" DECIMAL(26,2) NOT NULL,
  "total" DECIMAL(26,2) NOT NULL,
  "paid" DECIMAL(26,2) NOT NULL DEFAULT 0,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "voidedAt" TIMESTAMP(3),
  "voidedById" TEXT,
  "voidReason" TEXT,
  PRIMARY KEY ("id")
);
CREATE TABLE "PurchaseItem" (
  "id" TEXT NOT NULL,
  "purchaseId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "productName" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "unitCost" DECIMAL(12,2) NOT NULL,
  "discount" DECIMAL(26,2) NOT NULL,
  "tax" DECIMAL(26,2) NOT NULL,
  "lineTotal" DECIMAL(26,2) NOT NULL,
  "previousCost" DECIMAL(12,2) NOT NULL,
  "newCost" DECIMAL(12,2) NOT NULL,
  PRIMARY KEY ("id")
);
CREATE TABLE "SupplierPayment" (
  "id" TEXT NOT NULL,
  "purchaseId" TEXT NOT NULL,
  "requestKey" UUID NOT NULL,
  "method" "PaymentMethod" NOT NULL,
  "amount" DECIMAL(26,2) NOT NULL,
  "reference" TEXT,
  "userId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Purchase_requestKey_key" ON "Purchase"("requestKey");
CREATE UNIQUE INDEX "Purchase_supplier_reference_active" ON "Purchase"("supplierId","reference") WHERE "voidedAt" IS NULL;
CREATE UNIQUE INDEX "PurchaseItem_purchaseId_productId_key" ON "PurchaseItem"("purchaseId","productId");
CREATE UNIQUE INDEX "SupplierPayment_requestKey_key" ON "SupplierPayment"("requestKey");
ALTER TABLE "Purchase" ADD CONSTRAINT "Purchase_totals" CHECK ("discount" >= 0 AND "discount" <= "subtotal" AND "tax" >= 0 AND "total" = "subtotal" - "discount" + "tax" AND "paid" BETWEEN 0 AND "total" AND ("voidedAt" IS NULL OR "paid" = 0));
ALTER TABLE "PurchaseItem" ADD CONSTRAINT "PurchaseItem_totals" CHECK ("quantity" > 0 AND "discount" >= 0 AND "tax" >= 0 AND "discount" <= "unitCost" * "quantity" AND "lineTotal" = "unitCost" * "quantity" - "discount" + "tax");
ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_positive" CHECK ("amount" > 0);
ALTER TABLE "Purchase" ADD CONSTRAINT "Purchase_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Purchase" ADD CONSTRAINT "Purchase_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Purchase" ADD CONSTRAINT "Purchase_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PurchaseItem" ADD CONSTRAINT "PurchaseItem_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PurchaseItem" ADD CONSTRAINT "PurchaseItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase"("id") ON DELETE SET NULL ON UPDATE CASCADE;
