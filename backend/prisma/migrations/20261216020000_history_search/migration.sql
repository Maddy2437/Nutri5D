CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX "Customer_name_search" ON "Customer" USING GIN ("name" gin_trgm_ops);
CREATE INDEX "Customer_phone_search" ON "Customer" USING GIN ("phone" gin_trgm_ops);
CREATE INDEX "Invoice_number_search" ON "Invoice" USING GIN ("number" gin_trgm_ops);
CREATE INDEX "Invoice_customer_name_search" ON "Invoice" USING GIN ("customerName" gin_trgm_ops);
CREATE INDEX "Invoice_customer_phone_search" ON "Invoice" USING GIN ("customerPhone" gin_trgm_ops);
CREATE INDEX "Invoice_grandTotal_id_idx" ON "Invoice" ("grandTotal", "id");
CREATE INDEX "Payment_method_invoiceId_idx" ON "Payment" ("method", "invoiceId");
