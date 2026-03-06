-- AlterTable
ALTER TABLE "Meeting" ADD COLUMN "audioHash" TEXT;
ALTER TABLE "Meeting" ADD COLUMN "guestId" TEXT;
ALTER TABLE "Meeting" ADD COLUMN "previewExpiresAt" DATETIME;
ALTER TABLE "Meeting" ADD COLUMN "previewUsedAt" DATETIME;
