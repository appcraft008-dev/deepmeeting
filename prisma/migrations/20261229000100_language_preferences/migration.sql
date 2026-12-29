ALTER TABLE "User" ADD COLUMN "meetingLanguage" TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE "User" ADD COLUMN "minutesLanguage" TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE "Meeting" ADD COLUMN "meetingLanguage" TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE "Meeting" ADD COLUMN "minutesFallback" TEXT NOT NULL DEFAULT 'en';
ALTER TABLE "Meeting" ADD COLUMN "pendingLanguage" TEXT;
