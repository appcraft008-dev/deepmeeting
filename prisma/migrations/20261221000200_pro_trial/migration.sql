ALTER TABLE "Meeting" ADD COLUMN "trialState" TEXT;

CREATE TABLE "ProTrial" (
  "userId" TEXT NOT NULL PRIMARY KEY,
  "maxSeconds" INTEGER NOT NULL CHECK ("maxSeconds" > 0),
  "meetingId" TEXT,
  "usedAt" DATETIME,
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CHECK ("usedAt" IS NULL OR "meetingId" IS NOT NULL)
);
CREATE UNIQUE INDEX "ProTrial_meetingId_key" ON "ProTrial"("meetingId");
