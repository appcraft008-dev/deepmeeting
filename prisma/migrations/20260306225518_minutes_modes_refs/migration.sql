-- AlterTable
ALTER TABLE "Minutes" ADD COLUMN "detailLevel" TEXT;
ALTER TABLE "Minutes" ADD COLUMN "detectedConfidence" REAL;
ALTER TABLE "Minutes" ADD COLUMN "detectedMode" TEXT;
ALTER TABLE "Minutes" ADD COLUMN "detectedReason" TEXT;
ALTER TABLE "Minutes" ADD COLUMN "minutesJson" JSONB;
ALTER TABLE "Minutes" ADD COLUMN "mode" TEXT;
ALTER TABLE "Minutes" ADD COLUMN "sourceHash" TEXT;
