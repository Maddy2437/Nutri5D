CREATE TABLE "CashEntry" (
  "id" TEXT NOT NULL, "requestKey" UUID NOT NULL, "date" DATE NOT NULL, "kind" TEXT NOT NULL,
  "amount" DECIMAL(26,2) NOT NULL CHECK ("amount" <> 0), "note" TEXT NOT NULL CHECK (btrim("note") <> ''),
  "userId" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CashEntry_requestKey_key" ON "CashEntry"("requestKey");
CREATE TABLE "DailyClosing" (
  "date" DATE NOT NULL, "openingCash" DECIMAL(26,2) NOT NULL, "expectedCash" DECIMAL(26,2) NOT NULL,
  "countedCash" DECIMAL(26,2) NOT NULL, "variance" DECIMAL(26,2) NOT NULL, "note" TEXT, "summary" JSONB NOT NULL,
  "userId" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY ("date"),
  CHECK ("variance" = "countedCash" - "expectedCash")
);
ALTER TABLE "CashEntry" ADD CONSTRAINT "CashEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DailyClosing" ADD CONSTRAINT "DailyClosing_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
