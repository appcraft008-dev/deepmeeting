CREATE TABLE "TranscriptCorrection" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "transcriptId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "undo" BOOLEAN NOT NULL DEFAULT false,
    "snapshot" JSONB NOT NULL,
    CONSTRAINT "TranscriptCorrection_transcriptId_fkey" FOREIGN KEY ("transcriptId") REFERENCES "Transcript" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "TranscriptCorrection_transcriptId_key" ON "TranscriptCorrection"("transcriptId");
