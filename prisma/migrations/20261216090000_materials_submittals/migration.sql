-- CreateEnum
CREATE TYPE "OpsMaterialDocType" AS ENUM ('TDS', 'SDS', 'APPLICATION', 'INSTALLATION', 'CERTIFICATION', 'SUBMITTAL', 'OTHER');

-- CreateEnum
CREATE TYPE "OpsSourceOrigin" AS ENUM ('TENDER', 'OPS');

-- CreateEnum
CREATE TYPE "OpsSourceDocType" AS ENUM ('ARCHITECTURAL_DRAWING', 'FINISH_SCHEDULE', 'PAINTING_SPECIFICATION', 'ROOM_FINISH_SCHEDULE', 'INTERIOR_ELEVATION', 'ADDENDUM', 'CONSTRUCTION_REVISION', 'OTHER');

-- CreateEnum
CREATE TYPE "OpsScheduleStatus" AS ENUM ('DRAFT', 'APPROVED');

-- CreateEnum
CREATE TYPE "OpsItemOrigin" AS ENUM ('AI', 'MANUAL');

-- CreateEnum
CREATE TYPE "OpsItemStatus" AS ENUM ('PENDING_REVIEW', 'ACCEPTED', 'REJECTED');

-- CreateEnum
CREATE TYPE "OpsAiRunStatus" AS ENUM ('SUCCEEDED', 'FAILED', 'REFUSED');

-- CreateEnum
CREATE TYPE "OpsPdfKind" AS ENUM ('FILLABLE', 'FLAT');

-- CreateEnum
CREATE TYPE "OpsDrawdownStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'SENT', 'RECEIVED', 'SUBMITTED_TO_CLIENT', 'ACCEPTED', 'REJECTED', 'REVISION_REQUIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OpsSendState" AS ENUM ('NOT_SENT', 'QUEUED', 'SENT', 'FAILED', 'UNCERTAIN', 'SENT_OUTSIDE');

-- CreateTable
CREATE TABLE "ops_manufacturer" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalized" TEXT NOT NULL,
    "website" TEXT,
    "notes" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ops_manufacturer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_material" (
    "id" TEXT NOT NULL,
    "manufacturerId" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "productCode" TEXT,
    "category" TEXT NOT NULL,
    "description" TEXT,
    "finishes" TEXT[],
    "notes" TEXT,
    "archivedAt" TIMESTAMP(3),
    "archiveReason" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ops_material_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_material_document" (
    "id" TEXT NOT NULL,
    "materialId" TEXT NOT NULL,
    "type" "OpsMaterialDocType" NOT NULL,
    "title" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_material_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_material_doc_revision" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "fileId" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "label" TEXT,
    "notes" TEXT,
    "uploadedById" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_material_doc_revision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_project_material" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "materialId" TEXT NOT NULL,
    "notes" TEXT,
    "approvedById" TEXT NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "removedById" TEXT,

    CONSTRAINT "ops_project_material_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_source_document" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "origin" "OpsSourceOrigin" NOT NULL,
    "documentKey" TEXT NOT NULL,
    "versionRef" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "fileId" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "docType" "OpsSourceDocType" NOT NULL,
    "selectedById" TEXT NOT NULL,
    "selectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "removedById" TEXT,

    CONSTRAINT "ops_source_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_paint_schedule" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "status" "OpsScheduleStatus" NOT NULL DEFAULT 'DRAFT',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ops_paint_schedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_schedule_item" (
    "id" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "origin" "OpsItemOrigin" NOT NULL,
    "extractionRunId" TEXT,
    "status" "OpsItemStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "reference" TEXT,
    "manufacturer" TEXT,
    "product" TEXT,
    "colourName" TEXT,
    "colourCode" TEXT,
    "finish" TEXT,
    "surfaceType" TEXT,
    "location" TEXT,
    "sourceDocumentId" TEXT,
    "sheetOrPage" TEXT,
    "specSection" TEXT,
    "documentRevision" TEXT,
    "sourceExcerpt" TEXT,
    "isSubstitution" BOOLEAN NOT NULL DEFAULT false,
    "flags" TEXT[],
    "resolutionNote" TEXT,
    "requiresDrawdown" BOOLEAN NOT NULL DEFAULT false,
    "sampleQuantity" INTEGER,
    "aiOriginal" JSONB,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ops_schedule_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_schedule_item_change" (
    "id" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "note" TEXT,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_schedule_item_change_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_schedule_approval" (
    "id" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "approvedById" TEXT NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "supersededAt" TIMESTAMP(3),
    "supersededReason" TEXT,

    CONSTRAINT "ops_schedule_approval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_extraction_run" (
    "id" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "sources" JSONB NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "status" "OpsAiRunStatus" NOT NULL,
    "output" JSONB,
    "error" TEXT,
    "usage" JSONB,
    "itemCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_extraction_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_pdf_template" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "supplier" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_pdf_template_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_pdf_template_version" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "fileId" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "kind" "OpsPdfKind" NOT NULL,
    "detectedFields" JSONB NOT NULL,
    "pages" JSONB NOT NULL,
    "mapping" JSONB,
    "mappedById" TEXT,
    "mappedAt" TIMESTAMP(3),
    "uploadedById" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_pdf_template_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_supplier_contact" (
    "id" TEXT NOT NULL,
    "supplier" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "branch" TEXT,
    "notes" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ops_supplier_contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_drawdown_request" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "scheduleApprovalId" TEXT,
    "status" "OpsDrawdownStatus" NOT NULL DEFAULT 'DRAFT',
    "items" JSONB NOT NULL,
    "requiredBy" DATE,
    "instructions" TEXT,
    "manualValues" JSONB,
    "templateVersionId" TEXT,
    "generatedFileId" TEXT,
    "generatedSha256" TEXT,
    "generatedAt" TIMESTAMP(3),
    "pdfMethod" TEXT,
    "recipients" TEXT[],
    "subject" TEXT,
    "body" TEXT,
    "emailPreparation" TEXT,
    "approvalHash" TEXT,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "sendState" "OpsSendState" NOT NULL DEFAULT 'NOT_SENT',
    "messageId" TEXT,
    "sendError" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ops_drawdown_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_drawdown_event" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fromStatus" "OpsDrawdownStatus",
    "toStatus" "OpsDrawdownStatus",
    "note" TEXT,
    "fileId" TEXT,
    "attachmentKind" TEXT,
    "data" JSONB,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_drawdown_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_drawdown_ai_run" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "status" "OpsAiRunStatus" NOT NULL,
    "input" JSONB NOT NULL,
    "output" JSONB,
    "error" TEXT,
    "usage" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_drawdown_ai_run_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ops_manufacturer_normalized_key" ON "ops_manufacturer"("normalized");

-- CreateIndex
CREATE INDEX "ops_material_manufacturerId_idx" ON "ops_material"("manufacturerId");

-- CreateIndex
CREATE INDEX "ops_material_category_idx" ON "ops_material"("category");

-- CreateIndex
CREATE UNIQUE INDEX "ops_material_document_materialId_type_title_key" ON "ops_material_document"("materialId", "type", "title");

-- CreateIndex
CREATE INDEX "ops_material_doc_revision_fileId_idx" ON "ops_material_doc_revision"("fileId");

-- CreateIndex
CREATE UNIQUE INDEX "ops_material_doc_revision_documentId_revision_key" ON "ops_material_doc_revision"("documentId", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "ops_project_material_projectId_materialId_key" ON "ops_project_material"("projectId", "materialId");

-- CreateIndex
CREATE INDEX "ops_source_document_fileId_idx" ON "ops_source_document"("fileId");

-- CreateIndex
CREATE UNIQUE INDEX "ops_source_document_projectId_versionRef_key" ON "ops_source_document"("projectId", "versionRef");

-- CreateIndex
CREATE UNIQUE INDEX "ops_paint_schedule_projectId_key" ON "ops_paint_schedule"("projectId");

-- CreateIndex
CREATE INDEX "ops_schedule_item_scheduleId_idx" ON "ops_schedule_item"("scheduleId");

-- CreateIndex
CREATE INDEX "ops_schedule_item_change_itemId_idx" ON "ops_schedule_item_change"("itemId");

-- CreateIndex
CREATE INDEX "ops_schedule_approval_scheduleId_idx" ON "ops_schedule_approval"("scheduleId");

-- CreateIndex
CREATE UNIQUE INDEX "ops_pdf_template_name_key" ON "ops_pdf_template"("name");

-- CreateIndex
CREATE UNIQUE INDEX "ops_pdf_template_version_templateId_version_key" ON "ops_pdf_template_version"("templateId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "ops_supplier_contact_supplier_email_key" ON "ops_supplier_contact"("supplier", "email");

-- CreateIndex
CREATE UNIQUE INDEX "ops_drawdown_request_code_key" ON "ops_drawdown_request"("code");

-- CreateIndex
CREATE INDEX "ops_drawdown_request_projectId_idx" ON "ops_drawdown_request"("projectId");

-- CreateIndex
CREATE INDEX "ops_drawdown_request_status_idx" ON "ops_drawdown_request"("status");

-- CreateIndex
CREATE INDEX "ops_drawdown_event_requestId_idx" ON "ops_drawdown_event"("requestId");

-- CreateIndex
CREATE INDEX "ops_drawdown_event_fileId_idx" ON "ops_drawdown_event"("fileId");

-- AddForeignKey
ALTER TABLE "ops_material" ADD CONSTRAINT "ops_material_manufacturerId_fkey" FOREIGN KEY ("manufacturerId") REFERENCES "ops_manufacturer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_material_document" ADD CONSTRAINT "ops_material_document_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "ops_material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_material_doc_revision" ADD CONSTRAINT "ops_material_doc_revision_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "ops_material_document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_project_material" ADD CONSTRAINT "ops_project_material_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ops_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_project_material" ADD CONSTRAINT "ops_project_material_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "ops_material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_source_document" ADD CONSTRAINT "ops_source_document_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ops_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_paint_schedule" ADD CONSTRAINT "ops_paint_schedule_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ops_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_schedule_item" ADD CONSTRAINT "ops_schedule_item_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "ops_paint_schedule"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_schedule_item_change" ADD CONSTRAINT "ops_schedule_item_change_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "ops_paint_schedule"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_schedule_approval" ADD CONSTRAINT "ops_schedule_approval_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "ops_paint_schedule"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_extraction_run" ADD CONSTRAINT "ops_extraction_run_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "ops_paint_schedule"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_pdf_template_version" ADD CONSTRAINT "ops_pdf_template_version_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ops_pdf_template"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_drawdown_request" ADD CONSTRAINT "ops_drawdown_request_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ops_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_drawdown_event" ADD CONSTRAINT "ops_drawdown_event_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "ops_drawdown_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_drawdown_ai_run" ADD CONSTRAINT "ops_drawdown_ai_run_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "ops_drawdown_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Materials & Submittals history is preserved: these records cannot be edited or deleted.
CREATE OR REPLACE FUNCTION ops_ms_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER ops_schedule_item_change_no_update BEFORE UPDATE OR DELETE ON "ops_schedule_item_change" FOR EACH ROW EXECUTE FUNCTION ops_ms_immutable();
CREATE TRIGGER ops_schedule_item_change_no_truncate BEFORE TRUNCATE ON "ops_schedule_item_change" FOR EACH STATEMENT EXECUTE FUNCTION ops_ms_immutable();
CREATE TRIGGER ops_drawdown_event_no_update BEFORE UPDATE OR DELETE ON "ops_drawdown_event" FOR EACH ROW EXECUTE FUNCTION ops_ms_immutable();
CREATE TRIGGER ops_drawdown_event_no_truncate BEFORE TRUNCATE ON "ops_drawdown_event" FOR EACH STATEMENT EXECUTE FUNCTION ops_ms_immutable();
CREATE TRIGGER ops_material_doc_revision_no_update BEFORE UPDATE OR DELETE ON "ops_material_doc_revision" FOR EACH ROW EXECUTE FUNCTION ops_ms_immutable();
CREATE TRIGGER ops_material_doc_revision_no_truncate BEFORE TRUNCATE ON "ops_material_doc_revision" FOR EACH STATEMENT EXECUTE FUNCTION ops_ms_immutable();
