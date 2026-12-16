-- CreateEnum
CREATE TYPE "TaxTreatment" AS ENUM ('NONE', 'CGST_SGST', 'IGST');

-- CreateEnum
CREATE TYPE "PricingMode" AS ENUM ('EXCLUSIVE', 'INCLUSIVE');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'CARD', 'UPI', 'BANK_TRANSFER', 'OTHER');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('UNPAID', 'PARTIALLY_PAID', 'PAID');

-- AlterEnum
ALTER TYPE "MovementType" ADD VALUE 'SALE';

-- AlterTable
ALTER TABLE "InventoryMovement" ADD COLUMN     "invoiceItemId" TEXT;

-- AlterTable
ALTER TABLE "BusinessSettings" ADD COLUMN     "address" TEXT,
ADD COLUMN     "allowDiscounts" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "allowGuest" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "allowPriceOverrides" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "gstin" TEXT,
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "pricingMode" "PricingMode" NOT NULL DEFAULT 'EXCLUSIVE',
ADD COLUMN     "roundToRupee" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "taxTreatment" "TaxTreatment" NOT NULL DEFAULT 'NONE';

-- CreateTable
CREATE TABLE "Customer" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "address" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceSequence" (
    "year" INTEGER NOT NULL,
    "lastNumber" INTEGER NOT NULL,

    CONSTRAINT "InvoiceSequence_pkey" PRIMARY KEY ("year")
);

-- CreateTable
CREATE TABLE "Invoice" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "requestKey" UUID NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "customerId" TEXT,
    "sellerId" TEXT NOT NULL,
    "customerName" TEXT,
    "customerPhone" TEXT,
    "customerEmail" TEXT,
    "customerAddress" TEXT,
    "businessName" TEXT NOT NULL,
    "businessAddress" TEXT,
    "businessPhone" TEXT,
    "businessGstin" TEXT,
    "businessTimeZone" TEXT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "taxTreatment" "TaxTreatment" NOT NULL,
    "pricingMode" "PricingMode" NOT NULL,
    "subtotal" DECIMAL(26,2) NOT NULL,
    "itemDiscount" DECIMAL(26,2) NOT NULL,
    "cartDiscount" DECIMAL(26,2) NOT NULL,
    "taxableAmount" DECIMAL(26,2) NOT NULL,
    "taxAmount" DECIMAL(26,2) NOT NULL,
    "cgst" DECIMAL(26,2) NOT NULL,
    "sgst" DECIMAL(26,2) NOT NULL,
    "igst" DECIMAL(26,2) NOT NULL,
    "rounding" DECIMAL(26,2) NOT NULL,
    "grandTotal" DECIMAL(26,2) NOT NULL,
    "amountPaid" DECIMAL(26,2) NOT NULL,
    "paymentStatus" "PaymentStatus" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceItem" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "productName" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(12,2) NOT NULL,
    "catalogPrice" DECIMAL(12,2) NOT NULL,
    "unitCost" DECIMAL(12,2) NOT NULL,
    "mrp" DECIMAL(12,2) NOT NULL,
    "subtotal" DECIMAL(26,2) NOT NULL,
    "itemDiscount" DECIMAL(26,2) NOT NULL,
    "cartDiscount" DECIMAL(26,2) NOT NULL,
    "taxableAmount" DECIMAL(26,2) NOT NULL,
    "taxRate" DECIMAL(5,2) NOT NULL,
    "taxAmount" DECIMAL(26,2) NOT NULL,
    "cgst" DECIMAL(26,2) NOT NULL,
    "sgst" DECIMAL(26,2) NOT NULL,
    "igst" DECIMAL(26,2) NOT NULL,
    "lineTotal" DECIMAL(26,2) NOT NULL,

    CONSTRAINT "InvoiceItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "amount" DECIMAL(26,2) NOT NULL,
    "reference" TEXT,
    "status" "PaymentStatus" NOT NULL DEFAULT 'PAID',
    "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Customer_phone_key" ON "Customer"("phone");

-- CreateIndex
CREATE INDEX "Customer_name_idx" ON "Customer"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_number_key" ON "Invoice"("number");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_requestKey_key" ON "Invoice"("requestKey");

-- CreateIndex
CREATE INDEX "Invoice_createdAt_id_idx" ON "Invoice"("createdAt", "id");

-- CreateIndex
CREATE INDEX "Invoice_customerId_createdAt_idx" ON "Invoice"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "Invoice_sellerId_idx" ON "Invoice"("sellerId");

-- CreateIndex
CREATE INDEX "InvoiceItem_productId_idx" ON "InvoiceItem"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceItem_invoiceId_position_key" ON "InvoiceItem"("invoiceId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceItem_invoiceId_productId_key" ON "InvoiceItem"("invoiceId", "productId");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_invoiceId_position_key" ON "Payment"("invoiceId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryMovement_invoiceItemId_key" ON "InventoryMovement"("invoiceItemId");

-- AddForeignKey
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_invoiceItemId_fkey" FOREIGN KEY ("invoiceItemId") REFERENCES "InvoiceItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "Customer" ADD CONSTRAINT "Customer_normalized_phone" CHECK (
    "phone" ~ '^\+91[6-9][0-9]{9}$'
);

ALTER TABLE "InvoiceSequence" ADD CONSTRAINT "InvoiceSequence_positive_number" CHECK ("lastNumber" > 0);

ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_valid_totals" CHECK (
    "subtotal" >= 0 AND "itemDiscount" >= 0 AND "cartDiscount" >= 0
    AND "taxableAmount" >= 0 AND "cgst" >= 0 AND "sgst" >= 0 AND "igst" >= 0
    AND "taxAmount" = "cgst" + "sgst" + "igst"
    AND "subtotal" - "itemDiscount" - "cartDiscount" = "taxableAmount"
        + CASE WHEN "pricingMode" = 'INCLUSIVE' THEN "taxAmount" ELSE 0 END
    AND ABS("rounding") <= 0.50 AND "grandTotal" = "taxableAmount" + "taxAmount" + "rounding"
    AND "grandTotal" >= 0 AND "amountPaid" BETWEEN 0 AND "grandTotal"
    AND ("paymentStatus" <> 'PAID' OR "amountPaid" = "grandTotal")
);

ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_valid_totals" CHECK (
    "position" >= 0 AND "quantity" > 0 AND "unitPrice" >= 0 AND "unitCost" >= 0
    AND "catalogPrice" >= 0 AND "mrp" >= 0 AND "subtotal" = "unitPrice" * "quantity"
    AND "itemDiscount" >= 0 AND "cartDiscount" >= 0 AND "itemDiscount" + "cartDiscount" <= "subtotal"
    AND "taxRate" BETWEEN 0 AND 100 AND "cgst" >= 0 AND "sgst" >= 0 AND "igst" >= 0
    AND "taxableAmount" >= 0 AND "taxAmount" = "cgst" + "sgst" + "igst"
    AND "lineTotal" = "taxableAmount" + "taxAmount"
);

ALTER TABLE "Payment" ADD CONSTRAINT "Payment_positive_amount" CHECK ("position" >= 0 AND "amount" > 0);

ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_sale_reference" CHECK (
    ("type"::text = 'SALE' AND "invoiceItemId" IS NOT NULL AND "quantityChange" < 0)
    OR ("type"::text <> 'SALE' AND "invoiceItemId" IS NULL)
);
