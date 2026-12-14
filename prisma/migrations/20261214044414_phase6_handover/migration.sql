-- CreateEnum
CREATE TYPE "PlatJobStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'SUSPENDED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PlatMessageStatus" AS ENUM ('QUEUED', 'SENDING', 'SENT', 'FAILED', 'UNCERTAIN', 'SUSPENDED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TdrAwardStatus" AS ENUM ('DRAFT', 'CONFIRMED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TdrHandoverKind" AS ENUM ('OPS_PROJECT', 'DOCUMENT_TRANSFER', 'CRM_REGISTRATION', 'FINANCE_DELIVERY', 'NOTIFICATIONS');

-- CreateEnum
CREATE TYPE "TdrHandoverStatus" AS ENUM ('WAITING_MANUAL', 'QUEUED', 'SUCCEEDED', 'FAILED', 'SUSPENDED', 'SKIPPED', 'CANCELLED');

-- AlterTable
ALTER TABLE "fin_change_order" ADD COLUMN     "opsTransferJobId" TEXT,
ADD COLUMN     "opsTransferStatus" TEXT,
ADD COLUMN     "opsTransferredAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ops_scope_change" ADD COLUMN     "reference" TEXT;

-- CreateTable
CREATE TABLE "plat_integration_job" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "correlationId" TEXT NOT NULL,
    "automationKey" TEXT,
    "automationVersion" TEXT,
    "requestedById" TEXT,
    "payload" JSONB NOT NULL,
    "status" "PlatJobStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "nextRunAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "suspendedReason" TEXT,
    "result" JSONB,
    "sourceModule" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "plat_integration_job_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plat_integration_job_event" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "message" TEXT,
    "actorUserId" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plat_integration_job_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plat_outbound_message" (
    "id" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "correlationId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "automationKey" TEXT,
    "toUserId" TEXT,
    "toAddress" TEXT NOT NULL,
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "status" "PlatMessageStatus" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "providerId" TEXT,
    "providerKind" TEXT,
    "providerMessageId" TEXT,
    "lastError" TEXT,
    "sourceModule" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3),
    "reconciledById" TEXT,
    "reconciledAt" TIMESTAMP(3),
    "reconcileNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "plat_outbound_message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plat_provider" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "config" JSONB NOT NULL DEFAULT '{}',
    "secretEnc" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "lastCheckAt" TIMESTAMP(3),
    "lastCheckOk" BOOLEAN,
    "lastCheckMessage" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "plat_provider_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plat_automation_setting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "plat_automation_setting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "crm_award_registration" (
    "id" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "tenderId" TEXT NOT NULL,
    "tenderCode" TEXT NOT NULL,
    "projectName" TEXT NOT NULL,
    "companyReference" TEXT,
    "awardedValue" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "awardedAt" TIMESTAMP(3) NOT NULL,
    "registeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_award_registration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tdr_award" (
    "id" TEXT NOT NULL,
    "tenderId" TEXT NOT NULL,
    "status" "TdrAwardStatus" NOT NULL DEFAULT 'DRAFT',
    "awardedValue" DECIMAL(18,2),
    "currency" TEXT,
    "scope" TEXT,
    "clientCompanyId" TEXT,
    "clientName" TEXT,
    "siteName" TEXT,
    "addressLine1" TEXT,
    "addressLine2" TEXT,
    "city" TEXT,
    "region" TEXT,
    "postalCode" TEXT,
    "clientPoNumber" TEXT,
    "clientPoDate" DATE,
    "selectedVersionIds" TEXT[],
    "associateOpsProjectId" TEXT,
    "duplicateCheck" JSONB,
    "duplicateCheckedAt" TIMESTAMP(3),
    "duplicateOverrideReason" TEXT,
    "confirmedById" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "companyProjectId" TEXT,
    "companyReference" TEXT,
    "cancelledById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "correlationId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "tdr_award_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tdr_award_document" (
    "id" TEXT NOT NULL,
    "awardId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tdr_award_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tdr_handover_operation" (
    "id" TEXT NOT NULL,
    "awardId" TEXT NOT NULL,
    "kind" "TdrHandoverKind" NOT NULL,
    "department" TEXT NOT NULL,
    "status" "TdrHandoverStatus" NOT NULL,
    "statusReason" TEXT,
    "jobId" TEXT,
    "resultRef" TEXT,
    "resultLabel" TEXT,
    "completedAt" TIMESTAMP(3),
    "receiptRequired" BOOLEAN NOT NULL DEFAULT true,
    "receivedById" TEXT,
    "receivedAt" TIMESTAMP(3),
    "receiptNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tdr_handover_operation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "plat_integration_job_idempotencyKey_key" ON "plat_integration_job"("idempotencyKey");

-- CreateIndex
CREATE INDEX "plat_integration_job_status_nextRunAt_idx" ON "plat_integration_job"("status", "nextRunAt");

-- CreateIndex
CREATE INDEX "plat_integration_job_sourceType_sourceId_idx" ON "plat_integration_job"("sourceType", "sourceId");

-- CreateIndex
CREATE INDEX "plat_integration_job_automationKey_createdAt_idx" ON "plat_integration_job"("automationKey", "createdAt");

-- CreateIndex
CREATE INDEX "plat_integration_job_event_jobId_idx" ON "plat_integration_job_event"("jobId");

-- CreateIndex
CREATE UNIQUE INDEX "plat_outbound_message_idempotencyKey_key" ON "plat_outbound_message"("idempotencyKey");

-- CreateIndex
CREATE INDEX "plat_outbound_message_status_nextAttemptAt_idx" ON "plat_outbound_message"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "plat_outbound_message_sourceType_sourceId_idx" ON "plat_outbound_message"("sourceType", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "crm_award_registration_sourceKey_key" ON "crm_award_registration"("sourceKey");

-- CreateIndex
CREATE INDEX "crm_award_registration_companyId_idx" ON "crm_award_registration"("companyId");

-- CreateIndex
CREATE INDEX "tdr_award_tenderId_idx" ON "tdr_award"("tenderId");

-- CreateIndex
CREATE INDEX "tdr_award_status_idx" ON "tdr_award"("status");

-- CreateIndex
CREATE INDEX "tdr_award_document_awardId_idx" ON "tdr_award_document"("awardId");

-- CreateIndex
CREATE INDEX "tdr_award_document_fileId_idx" ON "tdr_award_document"("fileId");

-- CreateIndex
CREATE INDEX "tdr_handover_operation_status_idx" ON "tdr_handover_operation"("status");

-- CreateIndex
CREATE UNIQUE INDEX "tdr_handover_operation_awardId_kind_key" ON "tdr_handover_operation"("awardId", "kind");

-- AddForeignKey
ALTER TABLE "plat_integration_job_event" ADD CONSTRAINT "plat_integration_job_event_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "plat_integration_job"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tdr_award" ADD CONSTRAINT "tdr_award_tenderId_fkey" FOREIGN KEY ("tenderId") REFERENCES "tdr_tender"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tdr_award_document" ADD CONSTRAINT "tdr_award_document_awardId_fkey" FOREIGN KEY ("awardId") REFERENCES "tdr_award"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tdr_handover_operation" ADD CONSTRAINT "tdr_handover_operation_awardId_fkey" FOREIGN KEY ("awardId") REFERENCES "tdr_award"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- At most one non-cancelled award per tender: prevents duplicate award confirmations (cancelled awards are kept as history).
CREATE UNIQUE INDEX "tdr_award_one_active_per_tender" ON "tdr_award"("tenderId") WHERE "status" <> 'CANCELLED';
