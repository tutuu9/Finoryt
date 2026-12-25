CREATE TABLE "FinanceScenario" (
  "id" UUID NOT NULL PRIMARY KEY,
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "monthlyIncome" DECIMAL(38,18) NOT NULL CHECK ("monthlyIncome" >= 0),
  "monthlyExpenses" DECIMAL(38,18) NOT NULL CHECK ("monthlyExpenses" >= 0),
  "once" DECIMAL(38,18) NOT NULL,
  "months" INTEGER NOT NULL CHECK ("months" BETWEEN 1 AND 60),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "FinanceScenario_userId_name_key" ON "FinanceScenario"("userId", "name");
