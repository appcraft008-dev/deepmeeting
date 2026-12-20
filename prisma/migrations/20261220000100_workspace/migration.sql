ALTER TABLE "User" ADD COLUMN "uiLanguage" TEXT;
ALTER TABLE "Meeting" ADD COLUMN "uploadId" TEXT;
CREATE UNIQUE INDEX "Meeting_userId_uploadId_key" ON "Meeting"("userId", "uploadId");
