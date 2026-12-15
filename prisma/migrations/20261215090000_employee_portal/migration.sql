-- CreateEnum
CREATE TYPE "OpsThreadCategory" AS ENUM ('WORK_INSTRUCTIONS', 'PLAN_QUESTION', 'SITE_PROBLEM', 'MATERIALS', 'SAFETY', 'SCORE_CLARIFICATION', 'PHOTO_CORRECTION', 'OTHER');

-- AlterEnum
ALTER TYPE "OpsMemberRole" ADD VALUE 'SUPERINTENDENT';

-- AlterTable
ALTER TABLE "ops_assignment" ADD COLUMN     "changeNote" TEXT,
ADD COLUMN     "changedAt" TIMESTAMP(3),
ADD COLUMN     "workEnd" TEXT,
ADD COLUMN     "workStart" TEXT;

-- AlterTable
ALTER TABLE "ops_daily_plan" ADD COLUMN     "contentLanguage" TEXT NOT NULL DEFAULT 'en';

-- AlterTable
ALTER TABLE "ops_project" ADD COLUMN     "contentLanguage" TEXT NOT NULL DEFAULT 'en',
ADD COLUMN     "scopeOfWork" TEXT;

-- AlterTable
ALTER TABLE "ops_report" ADD COLUMN     "materialsNeeded" TEXT;

-- AlterTable
ALTER TABLE "ops_report_revision" ADD COLUMN     "materialsNeeded" TEXT;

-- AlterTable
ALTER TABLE "plat_user" ADD COLUMN     "languageConfirmedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ops_translation" (
    "id" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ops_translation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_announcement" (
    "id" TEXT NOT NULL,
    "projectId" TEXT,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'en',
    "important" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "archivedById" TEXT,

    CONSTRAINT "ops_announcement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_message_thread" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "projectId" TEXT,
    "category" "OpsThreadCategory" NOT NULL,
    "subject" TEXT NOT NULL,
    "planId" TEXT,
    "planVersion" INTEGER,
    "scoreEntryId" TEXT,
    "photoId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,

    CONSTRAINT "ops_message_thread_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_message" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_thread_read" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "lastReadAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ops_thread_read_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_portal_contact" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "approvedById" TEXT NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "ops_portal_contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_contact_consent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sharePhone" BOOLEAN NOT NULL DEFAULT false,
    "setById" TEXT NOT NULL,
    "setAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ops_contact_consent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ops_translation_entityType_entityId_idx" ON "ops_translation"("entityType", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "ops_translation_entityType_entityId_field_language_key" ON "ops_translation"("entityType", "entityId", "field", "language");

-- CreateIndex
CREATE INDEX "ops_announcement_projectId_idx" ON "ops_announcement"("projectId");

-- CreateIndex
CREATE INDEX "ops_message_thread_employeeId_idx" ON "ops_message_thread"("employeeId");

-- CreateIndex
CREATE INDEX "ops_message_thread_projectId_idx" ON "ops_message_thread"("projectId");

-- CreateIndex
CREATE INDEX "ops_message_thread_lastMessageAt_idx" ON "ops_message_thread"("lastMessageAt");

-- CreateIndex
CREATE INDEX "ops_message_threadId_idx" ON "ops_message"("threadId");

-- CreateIndex
CREATE UNIQUE INDEX "ops_thread_read_threadId_userId_key" ON "ops_thread_read"("threadId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ops_contact_consent_userId_key" ON "ops_contact_consent"("userId");

-- AddForeignKey
ALTER TABLE "ops_message" ADD CONSTRAINT "ops_message_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "ops_message_thread"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_thread_read" ADD CONSTRAINT "ops_thread_read_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "ops_message_thread"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Message history is preserved: messages cannot be edited or deleted.
CREATE OR REPLACE FUNCTION ops_message_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ops_message is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER ops_message_no_update BEFORE UPDATE OR DELETE ON "ops_message" FOR EACH ROW EXECUTE FUNCTION ops_message_immutable();
CREATE TRIGGER ops_message_no_truncate BEFORE TRUNCATE ON "ops_message" FOR EACH STATEMENT EXECUTE FUNCTION ops_message_immutable();
