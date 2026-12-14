-- CreateEnum
CREATE TYPE "TdrStatus" AS ENUM ('INVITED', 'IN_PROGRESS', 'SUBMITTED', 'WON', 'LOST', 'DECLINED', 'CANCELLED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "TdrFolder" AS ENUM ('INVITATION', 'DRAWINGS', 'SPECIFICATIONS', 'ADDENDUMS', 'TAKEOFFS', 'ESTIMATES', 'SUBMITTED_PRICING', 'CORRESPONDENCE', 'PURCHASE_ORDERS', 'HANDOVER');

-- CreateEnum
CREATE TYPE "TdrEstimateStatus" AS ENUM ('DRAFT', 'FINAL');

-- CreateEnum
CREATE TYPE "TdrLineCategory" AS ENUM ('LABOUR', 'MATERIALS', 'EQUIPMENT', 'SUBCONTRACTOR');

-- CreateEnum
CREATE TYPE "TdrReminderStatus" AS ENUM ('SCHEDULED', 'CANCELLED', 'SENT', 'FAILED', 'UNCERTAIN', 'SKIPPED');

-- CreateTable
CREATE TABLE "tdr_counter" (
    "key" TEXT NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "tdr_counter_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "tdr_opportunity" (
    "id" TEXT NOT NULL,
    "projectName" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "addressLine1" TEXT,
    "addressLine2" TEXT,
    "city" TEXT,
    "region" TEXT,
    "postalCode" TEXT,
    "normalizedAddress" TEXT,
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "tdr_opportunity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tdr_tender" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "opportunityId" TEXT NOT NULL,
    "clientCompanyId" TEXT,
    "clientContactId" TEXT,
    "estimatorId" TEXT,
    "invitationDate" DATE,
    "closingAt" TIMESTAMP(3) NOT NULL,
    "closingTimezone" TEXT NOT NULL,
    "closingLocal" TEXT NOT NULL,
    "siteVisitAt" TIMESTAMP(3),
    "siteVisitNotes" TEXT,
    "expectedStart" DATE,
    "expectedEnd" DATE,
    "scope" TEXT,
    "notes" TEXT,
    "status" "TdrStatus" NOT NULL DEFAULT 'INVITED',
    "statusReason" TEXT,
    "submittedAt" TIMESTAMP(3),
    "submittedRevisionId" TEXT,
    "submittedPrice" DECIMAL(18,2),
    "submittedCurrency" TEXT,
    "awardedValue" DECIMAL(18,2),
    "awardedCurrency" TEXT,
    "duplicateOverrideReason" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "tdr_tender_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tdr_status_change" (
    "id" TEXT NOT NULL,
    "tenderId" TEXT NOT NULL,
    "fromStatus" "TdrStatus" NOT NULL,
    "toStatus" "TdrStatus" NOT NULL,
    "reason" TEXT,
    "changedById" TEXT NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tdr_status_change_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tdr_document" (
    "id" TEXT NOT NULL,
    "tenderId" TEXT NOT NULL,
    "folder" "TdrFolder" NOT NULL,
    "title" TEXT NOT NULL,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tdr_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tdr_document_version" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "fileId" TEXT NOT NULL,
    "notes" TEXT,
    "uploadedById" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tdr_document_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tdr_estimate_revision" (
    "id" TEXT NOT NULL,
    "tenderId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "status" "TdrEstimateStatus" NOT NULL DEFAULT 'DRAFT',
    "currency" TEXT NOT NULL,
    "overheadMode" TEXT NOT NULL DEFAULT 'PERCENT',
    "overheadValue" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "markupPercent" DECIMAL(9,4) NOT NULL DEFAULT 0,
    "manualBidPrice" DECIMAL(18,2),
    "directCost" DECIMAL(18,2),
    "overheadAmount" DECIMAL(18,2),
    "totalCost" DECIMAL(18,2),
    "markupAmount" DECIMAL(18,2),
    "calculatedBid" DECIMAL(18,2),
    "bidPrice" DECIMAL(18,2),
    "notes" TEXT,
    "documentId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finalizedById" TEXT,
    "finalizedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "tdr_estimate_revision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tdr_estimate_line" (
    "id" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "category" "TdrLineCategory" NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit" TEXT,
    "unitCost" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "tdr_estimate_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tdr_reminder_rule" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'SUBMISSION',
    "offsetMinutes" INTEGER NOT NULL,
    "channel" TEXT NOT NULL,
    "notifyEstimator" BOOLEAN NOT NULL DEFAULT true,
    "extraUserIds" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tdr_reminder_rule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tdr_reminder" (
    "id" TEXT NOT NULL,
    "tenderId" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "recipientUserId" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "basisAt" TIMESTAMP(3) NOT NULL,
    "status" "TdrReminderStatus" NOT NULL DEFAULT 'SCHEDULED',
    "statusReason" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastAttemptAt" TIMESTAMP(3),
    "providerRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tdr_reminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tdr_opportunity_normalizedName_idx" ON "tdr_opportunity"("normalizedName");

-- CreateIndex
CREATE INDEX "tdr_opportunity_normalizedAddress_idx" ON "tdr_opportunity"("normalizedAddress");

-- CreateIndex
CREATE UNIQUE INDEX "tdr_tender_code_key" ON "tdr_tender"("code");

-- CreateIndex
CREATE INDEX "tdr_tender_status_closingAt_idx" ON "tdr_tender"("status", "closingAt");

-- CreateIndex
CREATE INDEX "tdr_tender_clientCompanyId_idx" ON "tdr_tender"("clientCompanyId");

-- CreateIndex
CREATE INDEX "tdr_tender_estimatorId_idx" ON "tdr_tender"("estimatorId");

-- CreateIndex
CREATE INDEX "tdr_status_change_tenderId_idx" ON "tdr_status_change"("tenderId");

-- CreateIndex
CREATE UNIQUE INDEX "tdr_document_tenderId_folder_title_key" ON "tdr_document"("tenderId", "folder", "title");

-- CreateIndex
CREATE INDEX "tdr_document_version_fileId_idx" ON "tdr_document_version"("fileId");

-- CreateIndex
CREATE UNIQUE INDEX "tdr_document_version_documentId_version_key" ON "tdr_document_version"("documentId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "tdr_estimate_revision_tenderId_revision_key" ON "tdr_estimate_revision"("tenderId", "revision");

-- CreateIndex
CREATE INDEX "tdr_estimate_line_revisionId_idx" ON "tdr_estimate_line"("revisionId");

-- CreateIndex
CREATE UNIQUE INDEX "tdr_reminder_idempotencyKey_key" ON "tdr_reminder"("idempotencyKey");

-- CreateIndex
CREATE INDEX "tdr_reminder_status_dueAt_idx" ON "tdr_reminder"("status", "dueAt");

-- CreateIndex
CREATE INDEX "tdr_reminder_tenderId_idx" ON "tdr_reminder"("tenderId");

-- AddForeignKey
ALTER TABLE "tdr_tender" ADD CONSTRAINT "tdr_tender_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "tdr_opportunity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tdr_status_change" ADD CONSTRAINT "tdr_status_change_tenderId_fkey" FOREIGN KEY ("tenderId") REFERENCES "tdr_tender"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tdr_document" ADD CONSTRAINT "tdr_document_tenderId_fkey" FOREIGN KEY ("tenderId") REFERENCES "tdr_tender"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tdr_document_version" ADD CONSTRAINT "tdr_document_version_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "tdr_document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tdr_estimate_revision" ADD CONSTRAINT "tdr_estimate_revision_tenderId_fkey" FOREIGN KEY ("tenderId") REFERENCES "tdr_tender"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tdr_estimate_line" ADD CONSTRAINT "tdr_estimate_line_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "tdr_estimate_revision"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tdr_reminder" ADD CONSTRAINT "tdr_reminder_tenderId_fkey" FOREIGN KEY ("tenderId") REFERENCES "tdr_tender"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
