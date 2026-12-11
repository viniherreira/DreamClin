-- Planos por prazo (3, 6 e 12 meses), sem plano mensal.
-- Só acrescenta: uma coluna nova em `subscriptions`, com o prazo mínimo (3
-- meses) para quem já existe. Nenhuma clínica tinha assinatura no Asaas nesta
-- data, então ninguém muda de cobrança por causa disto.
-- Rodar antes do merge de feat/planos-prazos.

ALTER TABLE "subscriptions"
  ADD COLUMN IF NOT EXISTS "termMonths" integer NOT NULL DEFAULT 3;

-- Conferir: todas as linhas com 3.
-- SELECT "termMonths", count(*) FROM "subscriptions" GROUP BY 1;
