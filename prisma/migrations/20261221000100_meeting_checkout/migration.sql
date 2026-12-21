CREATE TABLE "MeetingCheckout" (
  "sessionId" TEXT NOT NULL PRIMARY KEY,
  "meetingId" TEXT NOT NULL,
  "euroCents" INTEGER,
  "confirmedAt" DATETIME,
  "failedAt" DATETIME,
  FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "MeetingCheckout_meetingId_idx" ON "MeetingCheckout"("meetingId");

-- Existing unpaid sessions can still complete. Do not infer historical payment amounts.
INSERT INTO "MeetingCheckout" ("sessionId", "meetingId")
SELECT "stripeSessionId", MIN("id") FROM "Meeting"
WHERE "stripeSessionId" IS NOT NULL AND "payStatus" = 'UNPAID'
GROUP BY "stripeSessionId" HAVING COUNT(*) = 1;
