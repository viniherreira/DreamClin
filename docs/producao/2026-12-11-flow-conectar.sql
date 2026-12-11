-- "Conectar" do painel do riaflo (docs/specs/2026-12-11-conectar-pelo-riaflo-design.md).
-- Rodar no SQL Editor do Supabase, depois de 2026-11-30-flow.sql e 2026-12-01-assistente.sql.
-- Só acréscimo: uma tabela nova. Pode rodar de novo.
-- Sem as variáveis FLOW_* o app não usa esta tabela.

CREATE TABLE IF NOT EXISTS "flow_auth_codes" (
  "id"            TEXT         NOT NULL,
  "tenantId"      TEXT         NOT NULL,
  "userId"        TEXT         NOT NULL,
  "codeHash"      TEXT         NOT NULL,
  "codeChallenge" TEXT         NOT NULL,
  "redirectUri"   TEXT         NOT NULL,
  "expiresAt"     TIMESTAMP(3) NOT NULL,
  "usedAt"        TIMESTAMP(3),
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "flow_auth_codes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "flow_auth_codes_tenantId_fkey" FOREIGN KEY ("tenantId")
    REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "flow_auth_codes_codeHash_key" ON "flow_auth_codes"("codeHash");
CREATE INDEX IF NOT EXISTS "flow_auth_codes_tenantId_expiresAt_idx"
  ON "flow_auth_codes"("tenantId", "expiresAt");

-- Trava contra a API REST do Supabase (o Prisma conecta como postgres e ignora o RLS).
ALTER TABLE "flow_auth_codes" ENABLE ROW LEVEL SECURITY;
