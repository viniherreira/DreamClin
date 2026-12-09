-- Diferença cobrada na hora (subir de plano ou pôr mais gente no CRM no meio de
-- um período já pago). Só acrescenta colunas; nenhuma linha existente muda de
-- sentido: toda cobrança antiga fica como PERIOD e nenhuma assinatura tem
-- período pago registrado ainda.
-- Rodar antes do merge de feat/planos-diferenca.

ALTER TABLE "subscriptions"
  ADD COLUMN IF NOT EXISTS "paidMonthlyCents" integer;

ALTER TABLE "charges"
  ADD COLUMN IF NOT EXISTS "kind" text NOT NULL DEFAULT 'PERIOD',
  ADD COLUMN IF NOT EXISTS "change" jsonb,
  ADD COLUMN IF NOT EXISTS "appliedAt" timestamp(3);

-- Conferir:
-- SELECT kind, count(*) FROM "charges" GROUP BY 1;
-- SELECT count(*) FROM "subscriptions" WHERE "paidMonthlyCents" IS NOT NULL;  -- 0
