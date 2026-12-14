-- CreateEnum
CREATE TYPE "OpsProjectStatus" AS ENUM ('PENDING_SETUP', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OpsMemberRole" AS ENUM ('MANAGER', 'EMPLOYEE');

-- CreateEnum
CREATE TYPE "OpsContactRole" AS ENUM ('PROJECT_MANAGER', 'SUPERINTENDENT');

-- CreateEnum
CREATE TYPE "OpsPhaseStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETE');

-- CreateEnum
CREATE TYPE "OpsDocCategory" AS ENUM ('DRAWING', 'SPECIFICATION', 'ADDENDUM', 'PAINT_SCHEDULE', 'SAFETY', 'OTHER');

-- CreateEnum
CREATE TYPE "OpsPlanStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OpsPriority" AS ENUM ('HIGH', 'MEDIUM', 'LOW');

-- CreateTable
CREATE TABLE "ops_counter" (
    "key" TEXT NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ops_counter_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "ops_project" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "OpsProjectStatus" NOT NULL DEFAULT 'PENDING_SETUP',
    "description" TEXT,
    "clientCompanyId" TEXT,
    "companyProjectId" TEXT,
    "companyReference" TEXT,
    "sourceTenderId" TEXT,
    "plannedStart" DATE,
    "plannedEnd" DATE,
    "actualStart" DATE,
    "actualEnd" DATE,
    "completionOverrideReason" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ops_project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_site" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "addressLine1" TEXT NOT NULL,
    "addressLine2" TEXT,
    "city" TEXT NOT NULL,
    "region" TEXT,
    "postalCode" TEXT,
    "country" TEXT NOT NULL DEFAULT 'Canada',
    "instructions" TEXT,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ops_site_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_project_member" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "OpsMemberRole" NOT NULL,
    "addedById" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "ops_project_member_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_project_contact" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "crmContactId" TEXT NOT NULL,
    "role" "OpsContactRole" NOT NULL,
    "addedById" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "ops_project_contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_phase" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "plannedStart" DATE,
    "plannedEnd" DATE,
    "actualStart" DATE,
    "actualEnd" DATE,
    "percentComplete" INTEGER NOT NULL DEFAULT 0,
    "status" "OpsPhaseStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ops_phase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_phase_progress" (
    "id" TEXT NOT NULL,
    "phaseId" TEXT NOT NULL,
    "percent" INTEGER NOT NULL,
    "note" TEXT,
    "byUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_phase_progress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_assignment" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "siteId" TEXT,
    "phaseId" TEXT,
    "userId" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "notes" TEXT,
    "overrideReason" TEXT,
    "overrideById" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,

    CONSTRAINT "ops_assignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_document" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "siteId" TEXT,
    "category" "OpsDocCategory" NOT NULL,
    "title" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "sourceRef" TEXT,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_document_revision" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "label" TEXT,
    "fileId" TEXT NOT NULL,
    "notes" TEXT,
    "uploadedById" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_document_revision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_paint_item" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "siteId" TEXT,
    "location" TEXT NOT NULL,
    "surface" TEXT,
    "manufacturer" TEXT,
    "product" TEXT NOT NULL,
    "colourName" TEXT,
    "colourCode" TEXT,
    "finish" TEXT,
    "coats" INTEGER,
    "notes" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ops_paint_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_photo" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "siteId" TEXT,
    "reportId" TEXT,
    "fileId" TEXT NOT NULL,
    "caption" TEXT,
    "clientUploadId" TEXT,
    "uploadedById" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedForClient" BOOLEAN NOT NULL DEFAULT false,
    "approvedById" TEXT,

    CONSTRAINT "ops_photo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_daily_plan" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "siteId" TEXT,
    "planDate" DATE NOT NULL,
    "status" "OpsPlanStatus" NOT NULL DEFAULT 'DRAFT',
    "publishedVersion" INTEGER NOT NULL DEFAULT 0,
    "hasUnpublishedChanges" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ops_daily_plan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_plan_task" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "workArea" TEXT,
    "priority" "OpsPriority" NOT NULL DEFAULT 'MEDIUM',
    "expectedOutcome" TEXT,
    "assigneeIds" TEXT[],
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ops_plan_task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_plan_assignee" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "ops_plan_assignee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_plan_document" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "opsDocumentId" TEXT NOT NULL,

    CONSTRAINT "ops_plan_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_plan_version" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "changeNote" TEXT,
    "publishedById" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_plan_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_plan_ack" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "userId" TEXT NOT NULL,
    "statement" TEXT NOT NULL,
    "acknowledgedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "ops_plan_ack_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_report" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "siteId" TEXT,
    "planId" TEXT,
    "authorId" TEXT NOT NULL,
    "reportDate" DATE NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'en',
    "workCompleted" TEXT NOT NULL,
    "workRemaining" TEXT,
    "problems" TEXT,
    "notes" TEXT,
    "clientSubmissionId" TEXT NOT NULL,
    "currentRevision" INTEGER NOT NULL DEFAULT 1,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_report_revision" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "language" TEXT NOT NULL,
    "workCompleted" TEXT NOT NULL,
    "workRemaining" TEXT,
    "problems" TEXT,
    "notes" TEXT,
    "reason" TEXT,
    "editedById" TEXT NOT NULL,
    "editedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_report_revision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_score_entry" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "points" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "responsibleUserId" TEXT NOT NULL,
    "projectId" TEXT,
    "evidenceFileId" TEXT,
    "reversesEntryId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_score_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_scope_change" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acknowledgedById" TEXT,
    "acknowledgedAt" TIMESTAMP(3),

    CONSTRAINT "ops_scope_change_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ops_project_code_key" ON "ops_project"("code");

-- CreateIndex
CREATE UNIQUE INDEX "ops_project_companyProjectId_key" ON "ops_project"("companyProjectId");

-- CreateIndex
CREATE UNIQUE INDEX "ops_project_sourceTenderId_key" ON "ops_project"("sourceTenderId");

-- CreateIndex
CREATE INDEX "ops_project_status_idx" ON "ops_project"("status");

-- CreateIndex
CREATE INDEX "ops_site_projectId_idx" ON "ops_site"("projectId");

-- CreateIndex
CREATE INDEX "ops_project_member_userId_idx" ON "ops_project_member"("userId");

-- CreateIndex
CREATE INDEX "ops_project_member_projectId_idx" ON "ops_project_member"("projectId");

-- CreateIndex
CREATE INDEX "ops_project_contact_crmContactId_idx" ON "ops_project_contact"("crmContactId");

-- CreateIndex
CREATE INDEX "ops_project_contact_projectId_idx" ON "ops_project_contact"("projectId");

-- CreateIndex
CREATE INDEX "ops_phase_projectId_idx" ON "ops_phase"("projectId");

-- CreateIndex
CREATE INDEX "ops_assignment_userId_startDate_endDate_idx" ON "ops_assignment"("userId", "startDate", "endDate");

-- CreateIndex
CREATE INDEX "ops_assignment_projectId_idx" ON "ops_assignment"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "ops_document_sourceRef_key" ON "ops_document"("sourceRef");

-- CreateIndex
CREATE INDEX "ops_document_projectId_idx" ON "ops_document"("projectId");

-- CreateIndex
CREATE INDEX "ops_document_revision_fileId_idx" ON "ops_document_revision"("fileId");

-- CreateIndex
CREATE UNIQUE INDEX "ops_document_revision_documentId_revision_key" ON "ops_document_revision"("documentId", "revision");

-- CreateIndex
CREATE INDEX "ops_paint_item_projectId_idx" ON "ops_paint_item"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "ops_photo_clientUploadId_key" ON "ops_photo"("clientUploadId");

-- CreateIndex
CREATE INDEX "ops_photo_projectId_idx" ON "ops_photo"("projectId");

-- CreateIndex
CREATE INDEX "ops_photo_fileId_idx" ON "ops_photo"("fileId");

-- CreateIndex
CREATE INDEX "ops_daily_plan_projectId_planDate_idx" ON "ops_daily_plan"("projectId", "planDate");

-- CreateIndex
CREATE INDEX "ops_daily_plan_planDate_idx" ON "ops_daily_plan"("planDate");

-- CreateIndex
CREATE INDEX "ops_plan_assignee_userId_idx" ON "ops_plan_assignee"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ops_plan_assignee_planId_userId_key" ON "ops_plan_assignee"("planId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ops_plan_document_planId_opsDocumentId_key" ON "ops_plan_document"("planId", "opsDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "ops_plan_version_planId_version_key" ON "ops_plan_version"("planId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "ops_plan_ack_planId_version_userId_key" ON "ops_plan_ack"("planId", "version", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ops_report_clientSubmissionId_key" ON "ops_report"("clientSubmissionId");

-- CreateIndex
CREATE INDEX "ops_report_projectId_reportDate_idx" ON "ops_report"("projectId", "reportDate");

-- CreateIndex
CREATE INDEX "ops_report_authorId_reportDate_idx" ON "ops_report"("authorId", "reportDate");

-- CreateIndex
CREATE UNIQUE INDEX "ops_report_revision_reportId_revision_key" ON "ops_report_revision"("reportId", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "ops_score_entry_reversesEntryId_key" ON "ops_score_entry"("reversesEntryId");

-- CreateIndex
CREATE INDEX "ops_score_entry_userId_idx" ON "ops_score_entry"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ops_scope_change_sourceKey_key" ON "ops_scope_change"("sourceKey");

-- AddForeignKey
ALTER TABLE "ops_site" ADD CONSTRAINT "ops_site_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ops_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_project_member" ADD CONSTRAINT "ops_project_member_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ops_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_project_contact" ADD CONSTRAINT "ops_project_contact_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ops_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_phase" ADD CONSTRAINT "ops_phase_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ops_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_phase_progress" ADD CONSTRAINT "ops_phase_progress_phaseId_fkey" FOREIGN KEY ("phaseId") REFERENCES "ops_phase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_assignment" ADD CONSTRAINT "ops_assignment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ops_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_document" ADD CONSTRAINT "ops_document_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ops_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_document_revision" ADD CONSTRAINT "ops_document_revision_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "ops_document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_paint_item" ADD CONSTRAINT "ops_paint_item_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ops_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_photo" ADD CONSTRAINT "ops_photo_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ops_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_photo" ADD CONSTRAINT "ops_photo_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "ops_report"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_daily_plan" ADD CONSTRAINT "ops_daily_plan_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ops_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_plan_task" ADD CONSTRAINT "ops_plan_task_planId_fkey" FOREIGN KEY ("planId") REFERENCES "ops_daily_plan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_plan_assignee" ADD CONSTRAINT "ops_plan_assignee_planId_fkey" FOREIGN KEY ("planId") REFERENCES "ops_daily_plan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_plan_document" ADD CONSTRAINT "ops_plan_document_planId_fkey" FOREIGN KEY ("planId") REFERENCES "ops_daily_plan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_plan_version" ADD CONSTRAINT "ops_plan_version_planId_fkey" FOREIGN KEY ("planId") REFERENCES "ops_daily_plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_plan_ack" ADD CONSTRAINT "ops_plan_ack_planId_fkey" FOREIGN KEY ("planId") REFERENCES "ops_daily_plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_report" ADD CONSTRAINT "ops_report_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ops_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_report_revision" ADD CONSTRAINT "ops_report_revision_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "ops_report"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_scope_change" ADD CONSTRAINT "ops_scope_change_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ops_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
