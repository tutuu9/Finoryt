ALTER TABLE "LedgerEvent" ADD COLUMN "relatedAsset" TEXT;

CREATE TABLE "Reconciliation" (
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "key" TEXT NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('DUPLICATE','SPLIT','FX')),
  "ids" TEXT[] NOT NULL,
  "keepId" TEXT,
  "accepted" BOOLEAN NOT NULL,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("userId","key"),
  CHECK (cardinality("ids") BETWEEN 2 AND 4),
  CHECK (("kind" = 'SPLIT') = (cardinality("ids") > 2)),
  CHECK (("keepId" IS NOT NULL) = ("kind" = 'DUPLICATE' AND "accepted")),
  CHECK ("keepId" IS NULL OR "keepId" = ANY("ids"))
);
