CREATE TABLE "LibraryFolder" (
  "userId" TEXT NOT NULL,
  "path" TEXT NOT NULL,
  PRIMARY KEY ("userId", "path"),
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

INSERT OR IGNORE INTO "LibraryFolder" ("userId", "path")
SELECT "userId", "folder" FROM "LibraryEntry" WHERE "folder" <> '';

-- List durations without loading entire transcripts. A preview is not the original duration.
ALTER TABLE "Transcript" ADD COLUMN "durationSec" REAL;
UPDATE "Transcript" SET "durationSec" = json_extract("rawJson", '$.durationSec')
WHERE json_valid("rawJson") AND COALESCE(json_extract("rawJson", '$.preview'), 0) = 0;
