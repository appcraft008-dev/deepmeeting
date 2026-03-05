-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Meeting" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "title" TEXT NOT NULL,
    "meetingAt" DATETIME NOT NULL,
    "location" TEXT,
    "attendees" TEXT NOT NULL,
    "audioObjectKey" TEXT NOT NULL,
    "audioFilename" TEXT NOT NULL,
    "asrOutputLang" TEXT NOT NULL DEFAULT 'en',
    "status" TEXT NOT NULL DEFAULT 'UPLOADED',
    "error" TEXT,
    "payStatus" TEXT NOT NULL DEFAULT 'UNPAID',
    "stripeSessionId" TEXT,
    "paidAt" DATETIME
);
INSERT INTO "new_Meeting" ("attendees", "audioFilename", "audioObjectKey", "createdAt", "error", "id", "location", "meetingAt", "paidAt", "payStatus", "status", "stripeSessionId", "title", "updatedAt") SELECT "attendees", "audioFilename", "audioObjectKey", "createdAt", "error", "id", "location", "meetingAt", "paidAt", "payStatus", "status", "stripeSessionId", "title", "updatedAt" FROM "Meeting";
DROP TABLE "Meeting";
ALTER TABLE "new_Meeting" RENAME TO "Meeting";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
