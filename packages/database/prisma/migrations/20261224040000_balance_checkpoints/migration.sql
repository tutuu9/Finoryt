CREATE TABLE "BalanceCheckpoint" (
  "id" UUID NOT NULL PRIMARY KEY,
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "accountId" UUID NOT NULL REFERENCES "ExchangeAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "asset" TEXT NOT NULL,
  "date" DATE NOT NULL,
  "amount" DECIMAL(38,18) NOT NULL,
  "origin" TEXT NOT NULL CHECK ("origin" IN ('MANUAL', 'STATEMENT')),
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "BalanceCheckpoint_accountId_asset_date_key" ON "BalanceCheckpoint"("accountId", "asset", "date");
CREATE INDEX "BalanceCheckpoint_userId_idx" ON "BalanceCheckpoint"("userId");
