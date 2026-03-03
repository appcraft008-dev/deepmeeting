-- CreateTable
CREATE TABLE "RepairPatch" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "meetingId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fromSec" REAL NOT NULL,
    "toSec" REAL NOT NULL,
    "engine" TEXT NOT NULL,
    "segments" JSONB NOT NULL,
    "words" JSONB NOT NULL,
    "meta" JSONB,
    CONSTRAINT "RepairPatch_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "RepairPatch_meetingId_idx" ON "RepairPatch"("meetingId");

-- CreateIndex
CREATE INDEX "RepairPatch_meetingId_fromSec_toSec_idx" ON "RepairPatch"("meetingId", "fromSec", "toSec");
