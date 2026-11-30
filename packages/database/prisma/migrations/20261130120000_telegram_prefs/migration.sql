-- AlterTable
ALTER TABLE "TelegramLink" ADD COLUMN     "locale" TEXT NOT NULL DEFAULT 'pl',
ADD COLUMN     "showAmounts" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "taxYear" INTEGER;
