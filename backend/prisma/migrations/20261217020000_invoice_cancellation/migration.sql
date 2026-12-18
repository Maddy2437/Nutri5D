ALTER TYPE "MovementType" ADD VALUE 'SALE_CANCEL';
CREATE TABLE "InvoiceCancellation" (
  "invoiceId" TEXT NOT NULL, "reason" TEXT NOT NULL, "userId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY ("invoiceId")
);
CREATE TABLE "Refund" (
  "paymentId" TEXT NOT NULL, "invoiceId" TEXT NOT NULL, "method" "PaymentMethod" NOT NULL,
  "amount" DECIMAL(26,2) NOT NULL CHECK ("amount" >= 0), PRIMARY KEY ("paymentId")
);
ALTER TABLE "InventoryMovement" ADD COLUMN "cancelledInvoiceId" TEXT;
ALTER TABLE "InvoiceCancellation" ADD CONSTRAINT "InvoiceCancellation_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InvoiceCancellation" ADD CONSTRAINT "InvoiceCancellation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "InvoiceCancellation"("invoiceId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_cancelledInvoiceId_fkey" FOREIGN KEY ("cancelledInvoiceId") REFERENCES "InvoiceCancellation"("invoiceId") ON DELETE SET NULL ON UPDATE CASCADE;
