-- AlterTable
ALTER TABLE "plat_user" ADD COLUMN     "mfaLastUsedStep" INTEGER,
ADD COLUMN     "mfaPendingSecretEnc" TEXT,
ADD COLUMN     "passwordChangedAt" TIMESTAMP(3);
