-- CreateEnum
CREATE TYPE "FinProjectStatus" AS ENUM ('SETUP', 'ACTIVE', 'CLOSED_OUT');

-- CreateEnum
CREATE TYPE "FinCostCategory" AS ENUM ('LABOUR', 'MATERIALS', 'SUPPLIES', 'EQUIPMENT', 'SUBCONTRACTORS', 'TRANSPORT_ACCOMMODATION', 'SUPERVISION', 'OTHER_DIRECT', 'CONTINGENCY', 'OVERHEAD_ALLOCATION');

-- CreateEnum
CREATE TYPE "FinBudgetStatus" AS ENUM ('DRAFT', 'APPROVED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "FinChangeOrderStatus" AS ENUM ('DRAFT', 'APPROVED', 'REJECTED', 'VOID');

-- CreateEnum
CREATE TYPE "FinPoStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED', 'CLOSED');

-- CreateEnum
CREATE TYPE "FinExpenseDocStatus" AS ENUM ('DRAFT', 'POSTED', 'REVERSED');

-- CreateEnum
CREATE TYPE "FinExpenseDocType" AS ENUM ('SUPPLIER_INVOICE', 'PAYROLL', 'RECEIPT', 'OTHER');

-- CreateEnum
CREATE TYPE "FinClientInvoiceStatus" AS ENUM ('ISSUED', 'VOID');

-- CreateTable
CREATE TABLE "fin_counter" (
    "key" TEXT NOT NULL,
    "last" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "fin_counter_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "fin_project" (
    "id" TEXT NOT NULL,
    "companyProjectId" TEXT,
    "companyReference" TEXT,
    "jobNumber" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "clientName" TEXT,
    "clientCompanyId" TEXT,
    "projectAddress" TEXT,
    "currency" TEXT NOT NULL,
    "originalContractValue" DECIMAL(18,2) NOT NULL,
    "status" "FinProjectStatus" NOT NULL DEFAULT 'SETUP',
    "sourceTenderId" TEXT,
    "awardSnapshot" JSONB,
    "notes" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "closeoutNotes" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "fin_project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fin_client_po" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "poNumber" TEXT NOT NULL,
    "issuedDate" DATE,
    "amount" DECIMAL(18,2),
    "currency" TEXT NOT NULL,
    "description" TEXT,
    "fileId" TEXT,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fin_client_po_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fin_change_order" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "clientReference" TEXT,
    "status" "FinChangeOrderStatus" NOT NULL DEFAULT 'DRAFT',
    "statusReason" TEXT,
    "operationalScope" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "fileId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "fin_change_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fin_budget_revision" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "status" "FinBudgetStatus" NOT NULL DEFAULT 'DRAFT',
    "notes" TEXT,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "fin_budget_revision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fin_budget_line" (
    "id" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "category" "FinCostCategory" NOT NULL,
    "description" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "fin_budget_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fin_supplier" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fin_supplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fin_overhead_category" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fin_overhead_category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fin_approval_limit" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "maxAmount" DECIMAL(18,2) NOT NULL,
    "setById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fin_approval_limit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fin_internal_po" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" "FinCostCategory" NOT NULL,
    "currency" TEXT NOT NULL,
    "subtotal" DECIMAL(18,2) NOT NULL,
    "tax" DECIMAL(18,2) NOT NULL,
    "total" DECIMAL(18,2) NOT NULL,
    "responsibleUserId" TEXT,
    "status" "FinPoStatus" NOT NULL DEFAULT 'DRAFT',
    "statusReason" TEXT,
    "submittedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "fileId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "fin_internal_po_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fin_expense_doc" (
    "id" TEXT NOT NULL,
    "type" "FinExpenseDocType" NOT NULL,
    "supplierId" TEXT,
    "documentNumber" TEXT,
    "normalizedNumber" TEXT,
    "documentDate" DATE NOT NULL,
    "periodKey" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "subtotal" DECIMAL(18,2) NOT NULL,
    "tax" DECIMAL(18,2) NOT NULL,
    "total" DECIMAL(18,2) NOT NULL,
    "status" "FinExpenseDocStatus" NOT NULL DEFAULT 'DRAFT',
    "description" TEXT,
    "fileId" TEXT,
    "duplicateOverrideReason" TEXT,
    "postedById" TEXT,
    "postedAt" TIMESTAMP(3),
    "reversedById" TEXT,
    "reversedAt" TIMESTAMP(3),
    "reversalReason" TEXT,
    "reversalPeriodKey" TEXT,
    "correctsId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "fin_expense_doc_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fin_allocation" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "projectId" TEXT,
    "category" "FinCostCategory",
    "internalPoId" TEXT,
    "overheadCategoryId" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "tax" DECIMAL(18,2) NOT NULL,
    "memo" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "fin_allocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fin_expense_entry" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "allocationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "projectId" TEXT,
    "category" "FinCostCategory",
    "internalPoId" TEXT,
    "overheadCategoryId" TEXT,
    "currency" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "tax" DECIMAL(18,2) NOT NULL,
    "periodKey" TEXT NOT NULL,
    "reversalOfId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fin_expense_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fin_client_invoice" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "invoiceNumber" TEXT NOT NULL,
    "issueDate" DATE NOT NULL,
    "dueDate" DATE,
    "periodKey" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "subtotal" DECIMAL(18,2) NOT NULL,
    "tax" DECIMAL(18,2) NOT NULL,
    "total" DECIMAL(18,2) NOT NULL,
    "holdbackAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "holdbackReleasedAt" TIMESTAMP(3),
    "status" "FinClientInvoiceStatus" NOT NULL DEFAULT 'ISSUED',
    "voidReason" TEXT,
    "description" TEXT,
    "fileId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fin_client_invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fin_payment" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "receivedDate" DATE NOT NULL,
    "periodKey" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "method" TEXT,
    "reference" TEXT,
    "reversedAt" TIMESTAMP(3),
    "reversedById" TEXT,
    "reversalReason" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fin_payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fin_credit_note" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "issueDate" DATE NOT NULL,
    "periodKey" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "fileId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fin_credit_note_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fin_period" (
    "key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "changedById" TEXT NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT,

    CONSTRAINT "fin_period_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "fin_period_event" (
    "id" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "reason" TEXT,
    "actorUserId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fin_period_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fin_document" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "fin_document_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fin_project_companyProjectId_key" ON "fin_project"("companyProjectId");

-- CreateIndex
CREATE UNIQUE INDEX "fin_project_companyReference_key" ON "fin_project"("companyReference");

-- CreateIndex
CREATE UNIQUE INDEX "fin_project_jobNumber_key" ON "fin_project"("jobNumber");

-- CreateIndex
CREATE UNIQUE INDEX "fin_project_sourceTenderId_key" ON "fin_project"("sourceTenderId");

-- CreateIndex
CREATE INDEX "fin_project_clientCompanyId_idx" ON "fin_project"("clientCompanyId");

-- CreateIndex
CREATE UNIQUE INDEX "fin_client_po_projectId_poNumber_key" ON "fin_client_po"("projectId", "poNumber");

-- CreateIndex
CREATE UNIQUE INDEX "fin_change_order_projectId_number_key" ON "fin_change_order"("projectId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "fin_budget_revision_projectId_revision_key" ON "fin_budget_revision"("projectId", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "fin_supplier_normalizedName_key" ON "fin_supplier"("normalizedName");

-- CreateIndex
CREATE UNIQUE INDEX "fin_overhead_category_name_key" ON "fin_overhead_category"("name");

-- CreateIndex
CREATE UNIQUE INDEX "fin_approval_limit_userId_currency_key" ON "fin_approval_limit"("userId", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "fin_internal_po_number_key" ON "fin_internal_po"("number");

-- CreateIndex
CREATE INDEX "fin_internal_po_projectId_idx" ON "fin_internal_po"("projectId");

-- CreateIndex
CREATE INDEX "fin_internal_po_status_idx" ON "fin_internal_po"("status");

-- CreateIndex
CREATE INDEX "fin_expense_doc_supplierId_normalizedNumber_idx" ON "fin_expense_doc"("supplierId", "normalizedNumber");

-- CreateIndex
CREATE INDEX "fin_expense_doc_supplierId_documentDate_idx" ON "fin_expense_doc"("supplierId", "documentDate");

-- CreateIndex
CREATE UNIQUE INDEX "fin_expense_entry_reversalOfId_key" ON "fin_expense_entry"("reversalOfId");

-- CreateIndex
CREATE INDEX "fin_expense_entry_projectId_idx" ON "fin_expense_entry"("projectId");

-- CreateIndex
CREATE INDEX "fin_expense_entry_internalPoId_idx" ON "fin_expense_entry"("internalPoId");

-- CreateIndex
CREATE INDEX "fin_expense_entry_overheadCategoryId_idx" ON "fin_expense_entry"("overheadCategoryId");

-- CreateIndex
CREATE INDEX "fin_expense_entry_periodKey_idx" ON "fin_expense_entry"("periodKey");

-- CreateIndex
CREATE UNIQUE INDEX "fin_client_invoice_invoiceNumber_key" ON "fin_client_invoice"("invoiceNumber");

-- CreateIndex
CREATE INDEX "fin_client_invoice_projectId_idx" ON "fin_client_invoice"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "fin_credit_note_number_key" ON "fin_credit_note"("number");

-- CreateIndex
CREATE INDEX "fin_period_event_periodKey_idx" ON "fin_period_event"("periodKey");

-- AddForeignKey
ALTER TABLE "fin_client_po" ADD CONSTRAINT "fin_client_po_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "fin_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_change_order" ADD CONSTRAINT "fin_change_order_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "fin_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_budget_revision" ADD CONSTRAINT "fin_budget_revision_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "fin_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_budget_line" ADD CONSTRAINT "fin_budget_line_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "fin_budget_revision"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_internal_po" ADD CONSTRAINT "fin_internal_po_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "fin_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_allocation" ADD CONSTRAINT "fin_allocation_docId_fkey" FOREIGN KEY ("docId") REFERENCES "fin_expense_doc"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_client_invoice" ADD CONSTRAINT "fin_client_invoice_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "fin_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_payment" ADD CONSTRAINT "fin_payment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "fin_client_invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_credit_note" ADD CONSTRAINT "fin_credit_note_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "fin_client_invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_document" ADD CONSTRAINT "fin_document_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "fin_project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
