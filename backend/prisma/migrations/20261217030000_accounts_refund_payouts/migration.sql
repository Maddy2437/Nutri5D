ALTER TABLE "User" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;
CREATE TABLE "RefundDisbursement" (
  "paymentId" TEXT NOT NULL, "reference" TEXT, "userId" TEXT NOT NULL,
  "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY ("paymentId")
);
ALTER TABLE "RefundDisbursement" ADD CONSTRAINT "RefundDisbursement_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Refund"("paymentId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RefundDisbursement" ADD CONSTRAINT "RefundDisbursement_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
