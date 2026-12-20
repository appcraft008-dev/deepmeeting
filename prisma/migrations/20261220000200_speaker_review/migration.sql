ALTER TABLE "User" ADD COLUMN "speakerMode" TEXT NOT NULL DEFAULT 'exceptions';
ALTER TABLE "Transcript" ADD COLUMN "reviewToken" TEXT;
ALTER TABLE "Minutes" ADD COLUMN "briefText" TEXT;
