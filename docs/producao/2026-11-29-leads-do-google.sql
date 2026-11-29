-- CRM: leads que chegam pelos anúncios do Google (link de WhatsApp do Google).
-- Banco de produção (Supabase). Só acrescenta: um valor novo na origem do lead
-- (GOOGLE) e uma tabela nova vazia com os cliques no link. Nada existente muda.

-- 1) A origem "Google". ADD VALUE fica fora da transação.
ALTER TYPE "LeadSource" ADD VALUE IF NOT EXISTS 'GOOGLE';

-- 2) Os cliques no link de WhatsApp do Google.
BEGIN;

CREATE TABLE IF NOT EXISTS "google_ad_clicks" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "gclid" TEXT,
    "campaignId" TEXT,
    "adId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "usedAt" TIMESTAMP(3),
    "leadId" TEXT,

    CONSTRAINT "google_ad_clicks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "google_ad_clicks_tenantId_code_key" ON "google_ad_clicks"("tenantId", "code");
CREATE INDEX IF NOT EXISTS "google_ad_clicks_tenantId_createdAt_idx" ON "google_ad_clicks"("tenantId", "createdAt");

DO $$ BEGIN
  ALTER TABLE "google_ad_clicks" ADD CONSTRAINT "google_ad_clicks_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "google_ad_clicks" ENABLE ROW LEVEL SECURITY;

COMMIT;

-- 3) Conferência.
SELECT
  (SELECT count(*) FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'LeadSource' AND e.enumlabel = 'GOOGLE') AS origem_google,
  (SELECT relrowsecurity FROM pg_class WHERE relname = 'google_ad_clicks') AS rls_ligado,
  (SELECT count(*) FROM "google_ad_clicks") AS cliques;
