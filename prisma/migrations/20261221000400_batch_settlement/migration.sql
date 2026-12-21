ALTER TABLE "Transcription" ADD COLUMN "batchId" TEXT;
ALTER TABLE "Transcription" ADD COLUMN "failures" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Transcription" ADD COLUMN "releasedAt" DATETIME;
CREATE INDEX "Transcription_batchId_idx" ON "Transcription"("batchId");

CREATE TABLE "MeetingRefund" (
  "meetingId" TEXT NOT NULL PRIMARY KEY REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "sessionId" TEXT NOT NULL,
  "cents" INTEGER NOT NULL,
  "refundId" TEXT,
  "state" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "nextAttempt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "MeetingRefund_refundId_key" ON "MeetingRefund"("refundId");
