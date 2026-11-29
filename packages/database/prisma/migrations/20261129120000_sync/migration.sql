-- AlterTable
ALTER TABLE "SyncRun" ADD COLUMN     "errorCode" TEXT,
ADD COLUMN     "errorMessage" TEXT;

-- At most one active (queued or running) sync per account; enforced by the database, not only by the API.
CREATE UNIQUE INDEX "SyncRun_one_active_per_account" ON "SyncRun"("accountId") WHERE "status" IN ('QUEUED', 'RUNNING');
