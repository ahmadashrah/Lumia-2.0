-- CreateEnum
CREATE TYPE "OpsClientReportStatus" AS ENUM ('DRAFT', 'APPROVED', 'SENT', 'FAILED', 'UNCERTAIN', 'CANCELLED');

-- AlterTable
ALTER TABLE "plat_outbound_message" ADD COLUMN     "attachments" JSONB;

-- CreateTable
CREATE TABLE "ops_client_report" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "reportDate" DATE NOT NULL,
    "status" "OpsClientReportStatus" NOT NULL DEFAULT 'DRAFT',
    "preparation" TEXT NOT NULL,
    "sourceSnapshot" JSONB NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "clarifications" JSONB NOT NULL DEFAULT '[]',
    "recipients" JSONB NOT NULL DEFAULT '[]',
    "photoIds" TEXT[],
    "approvedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "approvalHash" TEXT,
    "messageId" TEXT,
    "sentAt" TIMESTAMP(3),
    "sendError" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "ops_client_report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_client_report_ai_run" (
    "id" TEXT NOT NULL,
    "clientReportId" TEXT NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "providerKind" TEXT NOT NULL,
    "model" TEXT,
    "input" JSONB NOT NULL,
    "output" JSONB,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "usage" JSONB,
    "requestedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_client_report_ai_run_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ops_client_report_projectId_reportDate_idx" ON "ops_client_report"("projectId", "reportDate");

-- CreateIndex
CREATE INDEX "ops_client_report_ai_run_clientReportId_idx" ON "ops_client_report_ai_run"("clientReportId");

-- AddForeignKey
ALTER TABLE "ops_client_report" ADD CONSTRAINT "ops_client_report_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ops_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_client_report_ai_run" ADD CONSTRAINT "ops_client_report_ai_run_clientReportId_fkey" FOREIGN KEY ("clientReportId") REFERENCES "ops_client_report"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
