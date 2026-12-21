ALTER TABLE "User" ADD COLUMN "timeZone" TEXT;

CREATE TABLE "LibraryEntry" (
    "meetingId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "folder" TEXT NOT NULL,
    "tags" TEXT NOT NULL,
    PRIMARY KEY ("meetingId","userId"),
    FOREIGN KEY ("meetingId") REFERENCES "Meeting" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
