-- CreateTable
CREATE TABLE "BillingCustomer" (
    "userId" TEXT NOT NULL PRIMARY KEY,
    "stripeId" TEXT NOT NULL,
    CONSTRAINT "BillingCustomer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BillingOrder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "cents" INTEGER NOT NULL,
    "credits" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activeKey" TEXT,
    "sessionId" TEXT,
    "subscriptionId" TEXT,
    "state" TEXT NOT NULL DEFAULT 'pending',
    CONSTRAINT "BillingOrder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "BillingCustomer" ("userId") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CreditGrant" (
    "invoiceId" TEXT NOT NULL PRIMARY KEY,
    "orderId" TEXT NOT NULL,
    "intent" TEXT NOT NULL,
    "paidAt" DATETIME NOT NULL,
    "expiresAt" DATETIME,
    "remaining" INTEGER NOT NULL,
    "refunded" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "CreditGrant_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "BillingOrder" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CreditUse" (
    "meetingId" TEXT NOT NULL PRIMARY KEY,
    "invoiceId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" DATETIME,
    CONSTRAINT "CreditUse_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "CreditGrant" ("invoiceId") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "BillingCustomer_stripeId_key" ON "BillingCustomer"("stripeId");

-- CreateIndex
CREATE UNIQUE INDEX "BillingOrder_activeKey_key" ON "BillingOrder"("activeKey");

-- CreateIndex
CREATE UNIQUE INDEX "BillingOrder_sessionId_key" ON "BillingOrder"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "BillingOrder_subscriptionId_key" ON "BillingOrder"("subscriptionId");

-- CreateIndex
CREATE INDEX "BillingOrder_userId_createdAt_idx" ON "BillingOrder"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CreditGrant_intent_key" ON "CreditGrant"("intent");

-- CreateIndex
CREATE INDEX "CreditGrant_orderId_idx" ON "CreditGrant"("orderId");

-- CreateIndex
CREATE INDEX "CreditUse_invoiceId_idx" ON "CreditUse"("invoiceId");
