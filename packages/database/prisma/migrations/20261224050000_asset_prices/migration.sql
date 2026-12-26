CREATE TABLE "AssetPrice" (
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "asset" TEXT NOT NULL,
  "date" DATE NOT NULL,
  "price" DECIMAL(38,18) NOT NULL CHECK ("price" > 0),
  "currency" TEXT NOT NULL,
  "origin" TEXT NOT NULL CHECK ("origin" IN ('MANUAL', 'FILE', 'MARKET', 'BROKER')),
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("userId", "asset", "date"),
  CHECK ("asset" <> "currency")
);
