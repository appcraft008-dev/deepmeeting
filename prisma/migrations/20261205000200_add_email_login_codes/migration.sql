CREATE TABLE "EmailLoginCode" (
    "emailKey" TEXT NOT NULL PRIMARY KEY,
    "challenge" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "sentAt" DATETIME NOT NULL,
    "windowStartedAt" DATETIME NOT NULL,
    "sends" INTEGER NOT NULL,
    "attempts" INTEGER NOT NULL
);
