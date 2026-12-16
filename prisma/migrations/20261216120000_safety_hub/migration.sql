-- CreateEnum
CREATE TYPE "SfyAudience" AS ENUM ('ALL_STAFF', 'MANAGEMENT');

-- CreateEnum
CREATE TYPE "SfyRevisionStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'SUPERSEDED', 'REJECTED');

-- CreateEnum
CREATE TYPE "SfyFormKind" AS ENUM ('DIGITAL', 'PDF');

-- CreateEnum
CREATE TYPE "SfySubmissionStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'REVIEWED');

-- CreateEnum
CREATE TYPE "SfyAssignVia" AS ENUM ('USER', 'ROLE', 'PROJECT');

-- CreateEnum
CREATE TYPE "SfyAttemptStatus" AS ENUM ('SUBMITTED', 'AWAITING_GRADING', 'PASSED', 'FAILED');

-- CreateEnum
CREATE TYPE "SfyVerification" AS ENUM ('UNVERIFIED', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "SfyHazardStatus" AS ENUM ('REPORTED', 'UNDER_REVIEW', 'CORRECTIVE_ACTION_REQUIRED', 'AWAITING_VERIFICATION', 'RESOLVED', 'REOPENED');

-- CreateEnum
CREATE TYPE "SfyPackageStatus" AS ENUM ('DRAFT', 'APPROVED', 'SUPERSEDED');

-- CreateTable
CREATE TABLE "sfy_category" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalized" TEXT NOT NULL,
    "description" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sfy_category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_document" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "description" TEXT,
    "audience" "SfyAudience" NOT NULL DEFAULT 'ALL_STAFF',
    "isEmergency" BOOLEAN NOT NULL DEFAULT false,
    "language" TEXT NOT NULL DEFAULT 'en',
    "tags" TEXT[],
    "archivedAt" TIMESTAMP(3),
    "archiveReason" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "sfy_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_document_revision" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "fileId" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "changeSummary" TEXT,
    "materialChange" BOOLEAN NOT NULL DEFAULT false,
    "status" "SfyRevisionStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "uploadedById" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "publishedAt" TIMESTAMP(3),
    "supersededAt" TIMESTAMP(3),

    CONSTRAINT "sfy_document_revision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_form_template" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "categoryId" TEXT,
    "kind" "SfyFormKind" NOT NULL,
    "confidential" BOOLEAN NOT NULL DEFAULT false,
    "requiresSignature" BOOLEAN NOT NULL DEFAULT true,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sfy_form_template_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_form_template_version" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "fields" JSONB,
    "fileId" TEXT,
    "sha256" TEXT NOT NULL,
    "publishedById" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,

    CONSTRAINT "sfy_form_template_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_form_submission" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "templateVersionId" TEXT NOT NULL,
    "confidential" BOOLEAN NOT NULL DEFAULT false,
    "projectId" TEXT,
    "subjectUserId" TEXT,
    "values" JSONB,
    "completedFileId" TEXT,
    "completedSha256" TEXT,
    "status" "SfySubmissionStatus" NOT NULL DEFAULT 'DRAFT',
    "contentHash" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submittedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "sfy_form_submission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_signature" (
    "id" TEXT NOT NULL,
    "subjectType" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "signerId" TEXT NOT NULL,
    "signerName" TEXT NOT NULL,
    "statement" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "sessionId" TEXT,
    "ip" TEXT,
    "signedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sfy_signature_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_attachment" (
    "id" TEXT NOT NULL,
    "subjectType" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "note" TEXT,
    "addedById" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sfy_attachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_course" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "requalifyAfter" TIMESTAMP(3),
    "requalifyReason" TEXT,
    "renewalMonths" INTEGER,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sfy_course_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_course_version" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "instructions" TEXT,
    "translations" JSONB,
    "readingRevisionIds" TEXT[],
    "mediaFileIds" TEXT[],
    "questions" JSONB,
    "passScore" INTEGER,
    "maxAttempts" INTEGER,
    "publishedById" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changeNote" TEXT,

    CONSTRAINT "sfy_course_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_assignment" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "via" "SfyAssignVia" NOT NULL,
    "viaRef" TEXT,
    "activity" TEXT,
    "dueDate" DATE,
    "assignedById" TEXT NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,

    CONSTRAINT "sfy_assignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_completion" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "courseVersionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "signatureId" TEXT NOT NULL,
    "attemptId" TEXT,
    "completedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sfy_completion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_test_attempt" (
    "id" TEXT NOT NULL,
    "courseVersionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "attemptNo" INTEGER NOT NULL,
    "answers" JSONB NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "autoPoints" INTEGER NOT NULL,
    "manualPoints" INTEGER,
    "maxPoints" INTEGER NOT NULL,
    "scorePercent" INTEGER,
    "status" "SfyAttemptStatus" NOT NULL,
    "gradedById" TEXT,
    "gradedAt" TIMESTAMP(3),
    "gradeNotes" JSONB,

    CONSTRAINT "sfy_test_attempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_certification" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "issuer" TEXT,
    "number" TEXT,
    "completedOn" DATE,
    "expiresOn" DATE,
    "fileId" TEXT,
    "verification" "SfyVerification" NOT NULL DEFAULT 'UNVERIFIED',
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "verificationNote" TEXT,
    "notes" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "sfy_certification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_requirement" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" "Role",
    "projectId" TEXT,
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "sfy_requirement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_reminder_rule" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "daysBefore" INTEGER NOT NULL,
    "notifyManagers" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "sfy_reminder_rule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_notice" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "dueOn" DATE NOT NULL,
    "ruleId" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),

    CONSTRAINT "sfy_notice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_hazard" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "projectId" TEXT,
    "siteLabel" TEXT,
    "location" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "activity" TEXT,
    "existingControls" TEXT,
    "immediateAttention" BOOLEAN NOT NULL DEFAULT false,
    "confidential" BOOLEAN NOT NULL DEFAULT false,
    "status" "SfyHazardStatus" NOT NULL DEFAULT 'REPORTED',
    "reportedById" TEXT NOT NULL,
    "reportedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "responsibleUserId" TEXT,
    "correctiveAction" TEXT,
    "targetDate" DATE,
    "resolutionNote" TEXT,
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "recurrenceOfId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "sfy_hazard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_hazard_event" (
    "id" TEXT NOT NULL,
    "hazardId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fromStatus" "SfyHazardStatus",
    "toStatus" "SfyHazardStatus",
    "note" TEXT,
    "fileId" TEXT,
    "data" JSONB,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sfy_hazard_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_hazard_link" (
    "id" TEXT NOT NULL,
    "hazardId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "note" TEXT,
    "addedById" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "sfy_hazard_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_project_item" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "note" TEXT,
    "addedById" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "sfy_project_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_package" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "SfyPackageStatus" NOT NULL DEFAULT 'DRAFT',
    "items" JSONB NOT NULL,
    "fileId" TEXT,
    "sha256" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),

    CONSTRAINT "sfy_package_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_package_send" (
    "id" TEXT NOT NULL,
    "packageId" TEXT NOT NULL,
    "recipients" JSONB NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "preparation" TEXT NOT NULL DEFAULT 'MANUAL',
    "approvalHash" TEXT,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "sendState" TEXT NOT NULL DEFAULT 'NOT_SENT',
    "messageId" TEXT,
    "sendError" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "sfy_package_send_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sfy_ai_run" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "task" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "sourceRevisionIds" TEXT[],
    "provider" TEXT NOT NULL,
    "model" TEXT,
    "promptVersion" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "output" JSONB,
    "error" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewOutcome" TEXT,
    "reviewNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sfy_ai_run_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sfy_category_normalized_key" ON "sfy_category"("normalized");

-- CreateIndex
CREATE INDEX "sfy_document_categoryId_idx" ON "sfy_document"("categoryId");

-- CreateIndex
CREATE INDEX "sfy_document_revision_fileId_idx" ON "sfy_document_revision"("fileId");

-- CreateIndex
CREATE UNIQUE INDEX "sfy_document_revision_documentId_revision_key" ON "sfy_document_revision"("documentId", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "sfy_form_template_name_key" ON "sfy_form_template"("name");

-- CreateIndex
CREATE UNIQUE INDEX "sfy_form_template_version_templateId_version_key" ON "sfy_form_template_version"("templateId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "sfy_form_submission_code_key" ON "sfy_form_submission"("code");

-- CreateIndex
CREATE INDEX "sfy_form_submission_projectId_idx" ON "sfy_form_submission"("projectId");

-- CreateIndex
CREATE INDEX "sfy_form_submission_createdById_idx" ON "sfy_form_submission"("createdById");

-- CreateIndex
CREATE INDEX "sfy_signature_subjectType_subjectId_idx" ON "sfy_signature"("subjectType", "subjectId");

-- CreateIndex
CREATE INDEX "sfy_signature_signerId_idx" ON "sfy_signature"("signerId");

-- CreateIndex
CREATE INDEX "sfy_attachment_subjectType_subjectId_idx" ON "sfy_attachment"("subjectType", "subjectId");

-- CreateIndex
CREATE INDEX "sfy_attachment_fileId_idx" ON "sfy_attachment"("fileId");

-- CreateIndex
CREATE UNIQUE INDEX "sfy_course_version_courseId_version_key" ON "sfy_course_version"("courseId", "version");

-- CreateIndex
CREATE INDEX "sfy_assignment_userId_idx" ON "sfy_assignment"("userId");

-- CreateIndex
CREATE INDEX "sfy_assignment_courseId_idx" ON "sfy_assignment"("courseId");

-- CreateIndex
CREATE INDEX "sfy_completion_userId_courseId_idx" ON "sfy_completion"("userId", "courseId");

-- CreateIndex
CREATE INDEX "sfy_test_attempt_userId_idx" ON "sfy_test_attempt"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "sfy_test_attempt_courseVersionId_userId_attemptNo_key" ON "sfy_test_attempt"("courseVersionId", "userId", "attemptNo");

-- CreateIndex
CREATE INDEX "sfy_certification_userId_idx" ON "sfy_certification"("userId");

-- CreateIndex
CREATE INDEX "sfy_requirement_projectId_idx" ON "sfy_requirement"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "sfy_notice_userId_kind_refId_dueOn_ruleId_key" ON "sfy_notice"("userId", "kind", "refId", "dueOn", "ruleId");

-- CreateIndex
CREATE UNIQUE INDEX "sfy_hazard_code_key" ON "sfy_hazard"("code");

-- CreateIndex
CREATE INDEX "sfy_hazard_projectId_idx" ON "sfy_hazard"("projectId");

-- CreateIndex
CREATE INDEX "sfy_hazard_status_idx" ON "sfy_hazard"("status");

-- CreateIndex
CREATE INDEX "sfy_hazard_reportedById_idx" ON "sfy_hazard"("reportedById");

-- CreateIndex
CREATE INDEX "sfy_hazard_event_hazardId_idx" ON "sfy_hazard_event"("hazardId");

-- CreateIndex
CREATE INDEX "sfy_hazard_event_fileId_idx" ON "sfy_hazard_event"("fileId");

-- CreateIndex
CREATE UNIQUE INDEX "sfy_hazard_link_hazardId_kind_refId_key" ON "sfy_hazard_link"("hazardId", "kind", "refId");

-- CreateIndex
CREATE INDEX "sfy_project_item_projectId_idx" ON "sfy_project_item"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "sfy_project_item_projectId_kind_refId_key" ON "sfy_project_item"("projectId", "kind", "refId");

-- CreateIndex
CREATE UNIQUE INDEX "sfy_package_code_key" ON "sfy_package"("code");

-- CreateIndex
CREATE UNIQUE INDEX "sfy_package_projectId_version_key" ON "sfy_package"("projectId", "version");

-- CreateIndex
CREATE INDEX "sfy_package_send_packageId_idx" ON "sfy_package_send"("packageId");

-- CreateIndex
CREATE INDEX "sfy_ai_run_userId_idx" ON "sfy_ai_run"("userId");

-- AddForeignKey
ALTER TABLE "sfy_document" ADD CONSTRAINT "sfy_document_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "sfy_category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sfy_document_revision" ADD CONSTRAINT "sfy_document_revision_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "sfy_document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sfy_form_template_version" ADD CONSTRAINT "sfy_form_template_version_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "sfy_form_template"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sfy_form_submission" ADD CONSTRAINT "sfy_form_submission_templateVersionId_fkey" FOREIGN KEY ("templateVersionId") REFERENCES "sfy_form_template_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sfy_course_version" ADD CONSTRAINT "sfy_course_version_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "sfy_course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sfy_assignment" ADD CONSTRAINT "sfy_assignment_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "sfy_course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sfy_test_attempt" ADD CONSTRAINT "sfy_test_attempt_courseVersionId_fkey" FOREIGN KEY ("courseVersionId") REFERENCES "sfy_course_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sfy_hazard_event" ADD CONSTRAINT "sfy_hazard_event_hazardId_fkey" FOREIGN KEY ("hazardId") REFERENCES "sfy_hazard"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sfy_package_send" ADD CONSTRAINT "sfy_package_send_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "sfy_package"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ── Safety Hub integrity: append-only history and immutable signed / published content ──
CREATE OR REPLACE FUNCTION sfy_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Safety Hub table % is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER sfy_signature_no_update BEFORE UPDATE OR DELETE ON "sfy_signature" FOR EACH ROW EXECUTE FUNCTION sfy_append_only();
CREATE TRIGGER sfy_signature_no_truncate BEFORE TRUNCATE ON "sfy_signature" FOR EACH STATEMENT EXECUTE FUNCTION sfy_append_only();
CREATE TRIGGER sfy_hazard_event_no_update BEFORE UPDATE OR DELETE ON "sfy_hazard_event" FOR EACH ROW EXECUTE FUNCTION sfy_append_only();
CREATE TRIGGER sfy_hazard_event_no_truncate BEFORE TRUNCATE ON "sfy_hazard_event" FOR EACH STATEMENT EXECUTE FUNCTION sfy_append_only();
CREATE TRIGGER sfy_completion_no_update BEFORE UPDATE OR DELETE ON "sfy_completion" FOR EACH ROW EXECUTE FUNCTION sfy_append_only();
CREATE TRIGGER sfy_form_template_version_no_update BEFORE UPDATE OR DELETE ON "sfy_form_template_version" FOR EACH ROW EXECUTE FUNCTION sfy_append_only();
CREATE TRIGGER sfy_course_version_no_update BEFORE UPDATE OR DELETE ON "sfy_course_version" FOR EACH ROW EXECUTE FUNCTION sfy_append_only();
CREATE TRIGGER sfy_attachment_no_update BEFORE UPDATE OR DELETE ON "sfy_attachment" FOR EACH ROW EXECUTE FUNCTION sfy_append_only();

-- Document revisions: the file, checksum and number never change; revisions are never deleted.
CREATE OR REPLACE FUNCTION sfy_revision_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Safety document revisions cannot be deleted'; END IF;
  IF NEW."fileId" <> OLD."fileId" OR NEW."sha256" <> OLD."sha256" OR NEW."revision" <> OLD."revision" OR NEW."documentId" <> OLD."documentId" OR NEW."uploadedById" <> OLD."uploadedById" OR NEW."uploadedAt" <> OLD."uploadedAt" THEN
    RAISE EXCEPTION 'The file of a safety document revision is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER sfy_document_revision_guard BEFORE UPDATE OR DELETE ON "sfy_document_revision" FOR EACH ROW EXECUTE FUNCTION sfy_revision_guard();

-- Test attempts: answers, attempt number and automatic points are immutable; attempts are never deleted.
CREATE OR REPLACE FUNCTION sfy_attempt_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Test attempts cannot be deleted'; END IF;
  IF NEW."answers"::text <> OLD."answers"::text OR NEW."attemptNo" <> OLD."attemptNo" OR NEW."userId" <> OLD."userId" OR NEW."courseVersionId" <> OLD."courseVersionId" OR NEW."autoPoints" <> OLD."autoPoints" OR NEW."submittedAt" <> OLD."submittedAt" THEN
    RAISE EXCEPTION 'Submitted test answers are immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER sfy_test_attempt_guard BEFORE UPDATE OR DELETE ON "sfy_test_attempt" FOR EACH ROW EXECUTE FUNCTION sfy_attempt_guard();
