ALTER TABLE "Meeting" ADD COLUMN "resultEmail" TEXT;
ALTER TABLE "Meeting" ADD COLUMN "deliveryStatus" TEXT;
ALTER TABLE "Meeting" ADD COLUMN "deliveryAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Meeting" ADD COLUMN "deliveryNextAt" DATETIME;
CREATE INDEX "Meeting_resultEmail_idx" ON "Meeting"("resultEmail");
CREATE INDEX "Meeting_deliveryStatus_deliveryNextAt_idx" ON "Meeting"("deliveryStatus", "deliveryNextAt");
