-- CreateEnum
CREATE TYPE "Role" AS ENUM ('CEO', 'EXECUTIVE', 'MANAGER', 'FINANCE', 'ESTIMATOR', 'C_AREA', 'FIELD');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'TERMINATED');

-- CreateEnum
CREATE TYPE "SwitchCategory" AS ENUM ('MODULE', 'INTEGRATION', 'AUTOMATION', 'AI', 'SECURITY', 'GLOBAL');

-- CreateEnum
CREATE TYPE "AuditResult" AS ENUM ('SUCCESS', 'DENIED', 'FAILURE');

-- CreateEnum
CREATE TYPE "FileScanStatus" AS ENUM ('PENDING', 'CLEAN', 'UNSCANNED', 'INFECTED', 'REJECTED');

-- CreateTable
CREATE TABLE "plat_user" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "passwordHash" TEXT NOT NULL,
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT true,
    "mfaSecretEnc" TEXT,
    "mfaEnabled" BOOLEAN NOT NULL DEFAULT false,
    "phone" TEXT,
    "preferredLanguage" TEXT NOT NULL DEFAULT 'en',
    "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "plat_user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plat_session" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "mfaVerified" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedReason" TEXT,
    "ip" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "plat_session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plat_permission_grant" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "permission" TEXT NOT NULL,
    "grantedById" TEXT NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plat_permission_grant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plat_switch" (
    "key" TEXT NOT NULL,
    "category" "SwitchCategory" NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "reason" TEXT,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "plat_switch_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "plat_audit_log" (
    "id" BIGSERIAL NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorUserId" TEXT,
    "actorName" TEXT,
    "actorRole" TEXT,
    "actorType" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entityType" TEXT,
    "entityId" TEXT,
    "before" JSONB,
    "after" JSONB,
    "reason" TEXT,
    "approval" JSONB,
    "result" "AuditResult" NOT NULL,
    "correlationId" TEXT NOT NULL,
    "automationKey" TEXT,
    "automationVersion" TEXT,
    "ip" TEXT,
    "prevHash" TEXT NOT NULL,
    "hash" TEXT NOT NULL,

    CONSTRAINT "plat_audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plat_company_project" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "sequence" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT NOT NULL,

    CONSTRAINT "plat_company_project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plat_project_ref_seq" (
    "year" INTEGER NOT NULL,
    "lastSeq" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "plat_project_ref_seq_pkey" PRIMARY KEY ("year")
);

-- CreateTable
CREATE TABLE "plat_project_ref_mapping" (
    "id" TEXT NOT NULL,
    "companyProjectId" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "recordType" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plat_project_ref_mapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plat_stored_file" (
    "id" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "scanStatus" "FileScanStatus" NOT NULL DEFAULT 'PENDING',
    "scanDetail" TEXT,
    "ownerModule" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plat_stored_file_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plat_rate_limit" (
    "key" TEXT NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "count" INTEGER NOT NULL,

    CONSTRAINT "plat_rate_limit_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "plat_retention_policy" (
    "id" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "recordType" TEXT NOT NULL,
    "retentionDays" INTEGER,
    "notes" TEXT,
    "updatedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "plat_retention_policy_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "plat_user_email_key" ON "plat_user"("email");

-- CreateIndex
CREATE UNIQUE INDEX "plat_session_tokenHash_key" ON "plat_session"("tokenHash");

-- CreateIndex
CREATE INDEX "plat_session_userId_idx" ON "plat_session"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "plat_permission_grant_userId_permission_key" ON "plat_permission_grant"("userId", "permission");

-- CreateIndex
CREATE INDEX "plat_audit_log_occurredAt_idx" ON "plat_audit_log"("occurredAt");

-- CreateIndex
CREATE INDEX "plat_audit_log_module_action_idx" ON "plat_audit_log"("module", "action");

-- CreateIndex
CREATE INDEX "plat_audit_log_entityType_entityId_idx" ON "plat_audit_log"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "plat_audit_log_actorUserId_idx" ON "plat_audit_log"("actorUserId");

-- CreateIndex
CREATE INDEX "plat_audit_log_correlationId_idx" ON "plat_audit_log"("correlationId");

-- CreateIndex
CREATE UNIQUE INDEX "plat_company_project_reference_key" ON "plat_company_project"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "plat_company_project_year_sequence_key" ON "plat_company_project"("year", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "plat_project_ref_mapping_module_recordType_recordId_key" ON "plat_project_ref_mapping"("module", "recordType", "recordId");

-- CreateIndex
CREATE UNIQUE INDEX "plat_project_ref_mapping_companyProjectId_module_recordType_key" ON "plat_project_ref_mapping"("companyProjectId", "module", "recordType");

-- CreateIndex
CREATE UNIQUE INDEX "plat_stored_file_storageKey_key" ON "plat_stored_file"("storageKey");

-- CreateIndex
CREATE INDEX "plat_stored_file_sha256_idx" ON "plat_stored_file"("sha256");

-- CreateIndex
CREATE UNIQUE INDEX "plat_retention_policy_module_recordType_key" ON "plat_retention_policy"("module", "recordType");

-- AddForeignKey
ALTER TABLE "plat_session" ADD CONSTRAINT "plat_session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "plat_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plat_permission_grant" ADD CONSTRAINT "plat_permission_grant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "plat_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plat_project_ref_mapping" ADD CONSTRAINT "plat_project_ref_mapping_companyProjectId_fkey" FOREIGN KEY ("companyProjectId") REFERENCES "plat_company_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ───── LUMIA protections ─────
-- Audit log is append-only: block UPDATE, DELETE and TRUNCATE for every role, including the owner.
CREATE OR REPLACE FUNCTION lumia_block_audit_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'plat_audit_log is append-only (% blocked)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER plat_audit_log_no_update BEFORE UPDATE OR DELETE ON "plat_audit_log"
  FOR EACH ROW EXECUTE FUNCTION lumia_block_audit_mutation();
CREATE TRIGGER plat_audit_log_no_truncate BEFORE TRUNCATE ON "plat_audit_log"
  FOR EACH STATEMENT EXECUTE FUNCTION lumia_block_audit_mutation();

-- Company project references are permanent: reference, year and sequence can never change, rows can never be deleted.
CREATE OR REPLACE FUNCTION lumia_protect_company_project() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'company project references cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.reference <> OLD.reference OR NEW.year <> OLD.year OR NEW.sequence <> OLD.sequence THEN
    RAISE EXCEPTION 'company project reference is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER plat_company_project_immutable BEFORE UPDATE OR DELETE ON "plat_company_project"
  FOR EACH ROW EXECUTE FUNCTION lumia_protect_company_project();
