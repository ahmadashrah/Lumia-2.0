-- CreateEnum
CREATE TYPE "CrmCompanyType" AS ENUM ('GENERAL_CONTRACTOR', 'OWNER', 'PROPERTY_MANAGER', 'DEVELOPER', 'CONSULTANT', 'SUBCONTRACTOR', 'OTHER');

-- CreateEnum
CREATE TYPE "CrmRecordStatus" AS ENUM ('ACTIVE', 'ARCHIVED', 'MERGED');

-- CreateEnum
CREATE TYPE "CrmContactRole" AS ENUM ('PROJECT_MANAGER', 'SUPERINTENDENT', 'ESTIMATOR', 'EXECUTIVE', 'PROPERTY_MANAGER', 'ACCOUNTS_PAYABLE', 'OTHER');

-- CreateEnum
CREATE TYPE "CrmAddressKind" AS ENUM ('OFFICE', 'MAILING', 'BILLING');

-- CreateEnum
CREATE TYPE "CrmChannelKind" AS ENUM ('EMAIL', 'PHONE', 'MOBILE');

-- CreateEnum
CREATE TYPE "CrmInteractionKind" AS ENUM ('NOTE', 'CALL', 'MEETING', 'EMAIL', 'SITE_VISIT', 'OTHER');

-- CreateTable
CREATE TABLE "crm_company" (
    "id" TEXT NOT NULL,
    "legalName" TEXT NOT NULL,
    "operatingName" TEXT,
    "normalizedName" TEXT NOT NULL,
    "type" "CrmCompanyType" NOT NULL DEFAULT 'OTHER',
    "phone" TEXT,
    "phoneNormalized" TEXT,
    "email" TEXT,
    "emailDomain" TEXT,
    "website" TEXT,
    "background" TEXT,
    "notes" TEXT,
    "customFields" JSONB NOT NULL DEFAULT '[]',
    "status" "CrmRecordStatus" NOT NULL DEFAULT 'ACTIVE',
    "mergedIntoId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "crm_company_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_address" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "kind" "CrmAddressKind" NOT NULL,
    "line1" TEXT NOT NULL,
    "line2" TEXT,
    "city" TEXT,
    "region" TEXT,
    "postalCode" TEXT,
    "country" TEXT,

    CONSTRAINT "crm_address_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_contact" (
    "id" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "currentCompanyId" TEXT,
    "position" TEXT,
    "department" TEXT,
    "roles" "CrmContactRole"[],
    "notes" TEXT,
    "status" "CrmRecordStatus" NOT NULL DEFAULT 'ACTIVE',
    "mergedIntoId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "crm_contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_contact_channel" (
    "id" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "kind" "CrmChannelKind" NOT NULL,
    "value" TEXT NOT NULL,
    "normalized" TEXT NOT NULL,
    "label" TEXT,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "crm_contact_channel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_employment" (
    "id" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "position" TEXT,
    "department" TEXT,
    "startDate" DATE,
    "endDate" DATE,
    "current" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "recordedById" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_employment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_interaction" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "contactId" TEXT,
    "kind" "CrmInteractionKind" NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "summary" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_interaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_document" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "notes" TEXT,
    "documentDate" DATE,
    "uploadedById" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "crm_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_document_link" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "companyId" TEXT,
    "contactId" TEXT,
    "linkedById" TEXT NOT NULL,
    "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_document_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_merge" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "survivorId" TEXT NOT NULL,
    "mergedId" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "mergedById" TEXT NOT NULL,
    "mergedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_merge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_duplicate_dismissal" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "aId" TEXT NOT NULL,
    "bId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "dismissedById" TEXT NOT NULL,
    "dismissedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_duplicate_dismissal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "crm_company_normalizedName_idx" ON "crm_company"("normalizedName");

-- CreateIndex
CREATE INDEX "crm_company_phoneNormalized_idx" ON "crm_company"("phoneNormalized");

-- CreateIndex
CREATE INDEX "crm_company_emailDomain_idx" ON "crm_company"("emailDomain");

-- CreateIndex
CREATE INDEX "crm_company_status_idx" ON "crm_company"("status");

-- CreateIndex
CREATE UNIQUE INDEX "crm_address_companyId_kind_key" ON "crm_address"("companyId", "kind");

-- CreateIndex
CREATE INDEX "crm_contact_normalizedName_idx" ON "crm_contact"("normalizedName");

-- CreateIndex
CREATE INDEX "crm_contact_currentCompanyId_idx" ON "crm_contact"("currentCompanyId");

-- CreateIndex
CREATE INDEX "crm_contact_status_idx" ON "crm_contact"("status");

-- CreateIndex
CREATE INDEX "crm_contact_channel_normalized_idx" ON "crm_contact_channel"("normalized");

-- CreateIndex
CREATE UNIQUE INDEX "crm_contact_channel_contactId_kind_normalized_key" ON "crm_contact_channel"("contactId", "kind", "normalized");

-- CreateIndex
CREATE INDEX "crm_employment_contactId_idx" ON "crm_employment"("contactId");

-- CreateIndex
CREATE INDEX "crm_employment_companyId_idx" ON "crm_employment"("companyId");

-- CreateIndex
CREATE INDEX "crm_interaction_companyId_idx" ON "crm_interaction"("companyId");

-- CreateIndex
CREATE INDEX "crm_interaction_contactId_idx" ON "crm_interaction"("contactId");

-- CreateIndex
CREATE INDEX "crm_document_fileId_idx" ON "crm_document"("fileId");

-- CreateIndex
CREATE INDEX "crm_document_link_companyId_idx" ON "crm_document_link"("companyId");

-- CreateIndex
CREATE INDEX "crm_document_link_contactId_idx" ON "crm_document_link"("contactId");

-- CreateIndex
CREATE UNIQUE INDEX "crm_document_link_documentId_companyId_contactId_key" ON "crm_document_link"("documentId", "companyId", "contactId");

-- CreateIndex
CREATE UNIQUE INDEX "crm_merge_mergedId_key" ON "crm_merge"("mergedId");

-- CreateIndex
CREATE INDEX "crm_merge_survivorId_idx" ON "crm_merge"("survivorId");

-- CreateIndex
CREATE UNIQUE INDEX "crm_duplicate_dismissal_kind_aId_bId_key" ON "crm_duplicate_dismissal"("kind", "aId", "bId");

-- AddForeignKey
ALTER TABLE "crm_address" ADD CONSTRAINT "crm_address_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "crm_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_contact_channel" ADD CONSTRAINT "crm_contact_channel_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "crm_contact"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_employment" ADD CONSTRAINT "crm_employment_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "crm_contact"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_employment" ADD CONSTRAINT "crm_employment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "crm_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_interaction" ADD CONSTRAINT "crm_interaction_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "crm_company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_interaction" ADD CONSTRAINT "crm_interaction_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "crm_contact"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_document_link" ADD CONSTRAINT "crm_document_link_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "crm_document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_document_link" ADD CONSTRAINT "crm_document_link_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "crm_company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_document_link" ADD CONSTRAINT "crm_document_link_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "crm_contact"("id") ON DELETE SET NULL ON UPDATE CASCADE;
