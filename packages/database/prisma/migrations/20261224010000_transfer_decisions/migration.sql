CREATE UNIQUE INDEX "LedgerEvent_userId_id_key" ON "LedgerEvent" ("userId", "id");

CREATE TABLE "TransferDecision" (
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "outId" TEXT NOT NULL,
  "inId" TEXT NOT NULL,
  "accepted" BOOLEAN NOT NULL,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("userId", "outId", "inId"),
  CHECK ("outId" <> "inId"),
  FOREIGN KEY ("userId", "outId") REFERENCES "LedgerEvent"("userId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("userId", "inId") REFERENCES "LedgerEvent"("userId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "TransferDecision_outgoing" ON "TransferDecision" ("userId","outId") WHERE "accepted";
CREATE UNIQUE INDEX "TransferDecision_incoming" ON "TransferDecision" ("userId","inId") WHERE "accepted";
