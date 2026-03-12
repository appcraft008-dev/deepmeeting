/*
  Warnings:

  - You are about to alter the column `attendees` on the `Meeting` table. The data in that column could be lost. The data in that column will be cast from `String` to `Json`.

*/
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
    "attendees" JSONB NOT NULL,
    "attendeesRaw" TEXT,
    "audioObjectKey" TEXT NOT NULL,
    "audioFilename" TEXT NOT NULL,
    "asrOutputLang" TEXT NOT NULL DEFAULT 'en',
    "guestId" TEXT,
    "userId" TEXT,
    "previewUsedAt" DATETIME,
    "previewExpiresAt" DATETIME,
    "audioHash" TEXT,
    "status" TEXT NOT NULL DEFAULT 'UPLOADED',
    "error" TEXT,
    "payStatus" TEXT NOT NULL DEFAULT 'UNPAID',
    "stripeSessionId" TEXT,
    "paidAt" DATETIME,
    CONSTRAINT "Meeting_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Meeting" ("asrOutputLang", "attendees", "audioFilename", "audioHash", "audioObjectKey", "createdAt", "error", "guestId", "id", "location", "meetingAt", "paidAt", "payStatus", "previewExpiresAt", "previewUsedAt", "status", "stripeSessionId", "title", "updatedAt", "userId") SELECT "asrOutputLang", "attendees", "audioFilename", "audioHash", "audioObjectKey", "createdAt", "error", "guestId", "id", "location", "meetingAt", "paidAt", "payStatus", "previewExpiresAt", "previewUsedAt", "status", "stripeSessionId", "title", "updatedAt", "userId" FROM "Meeting";
DROP TABLE "Meeting";
ALTER TABLE "new_Meeting" RENAME TO "Meeting";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
