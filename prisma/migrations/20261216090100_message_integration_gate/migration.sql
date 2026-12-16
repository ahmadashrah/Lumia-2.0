-- Outbound messages may be gated by an integration switch re-checked before every send attempt.
ALTER TABLE "plat_outbound_message" ADD COLUMN "integrationKey" TEXT;
