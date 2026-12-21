CREATE TABLE "TranscriptionQuota" (
    "userId" TEXT NOT NULL PRIMARY KEY REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "monthlyMinutes" INTEGER NOT NULL CHECK ("monthlyMinutes" > 0),
    "centsPerMinute" INTEGER CHECK ("centsPerMinute" > 0)
);

CREATE TABLE "Transcription" (
    "meetingId" TEXT NOT NULL PRIMARY KEY REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "userId" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL,
    "month" TEXT,
    "free" INTEGER NOT NULL DEFAULT 0,
    "prefix" BOOLEAN NOT NULL DEFAULT false,
    "cents" INTEGER,
    "attempt" TEXT,
    "sessionId" TEXT,
    "paidAt" DATETIME
);
CREATE UNIQUE INDEX "Transcription_attempt_key" ON "Transcription"("attempt");
CREATE UNIQUE INDEX "Transcription_sessionId_key" ON "Transcription"("sessionId");
CREATE INDEX "Transcription_userId_month_idx" ON "Transcription"("userId", "month");
