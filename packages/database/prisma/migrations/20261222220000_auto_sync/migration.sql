-- CreateEnum
CREATE TYPE "SyncTrigger" AS ENUM ('USER', 'SCHEDULE');

-- AlterTable
ALTER TABLE "ExchangeAccount" ADD COLUMN     "autoSync" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "SyncRun" ADD COLUMN     "trigger" "SyncTrigger" NOT NULL DEFAULT 'USER';
