-- Conector do Flow (agentes de IA), 30/11/2026.
-- Só acréscimo: três tabelas novas, sem mexer em dado. Pode rodar de novo.
-- Sem as variáveis FLOW_* o app não usa estas tabelas.

CREATE TABLE IF NOT EXISTS "flow_connections" (
  "id"         TEXT         NOT NULL,
  "tenantId"   TEXT         NOT NULL,
  "accountId"  TEXT         NOT NULL,
  "disabledAt" TIMESTAMP(3),
  "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "flow_connections_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "flow_connections_tenantId_fkey" FOREIGN KEY ("tenantId")
    REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "flow_connections_tenantId_key" ON "flow_connections"("tenantId");
CREATE UNIQUE INDEX IF NOT EXISTS "flow_connections_accountId_key" ON "flow_connections"("accountId");

CREATE TABLE IF NOT EXISTS "flow_executions" (
  "id"        TEXT         NOT NULL,
  "tenantId"  TEXT         NOT NULL,
  "actionId"  TEXT         NOT NULL,
  "response"  JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "flow_executions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "flow_executions_tenantId_fkey" FOREIGN KEY ("tenantId")
    REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "flow_executions_actionId_key" ON "flow_executions"("actionId");
CREATE INDEX IF NOT EXISTS "flow_executions_tenantId_createdAt_idx"
  ON "flow_executions"("tenantId", "createdAt");

CREATE TABLE IF NOT EXISTS "flow_approvals" (
  "id"         TEXT         NOT NULL,
  "tenantId"   TEXT         NOT NULL,
  "approvalId" TEXT         NOT NULL,
  "expiresAt"  TIMESTAMP(3) NOT NULL,
  "resolvedAt" TIMESTAMP(3),
  CONSTRAINT "flow_approvals_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "flow_approvals_tenantId_fkey" FOREIGN KEY ("tenantId")
    REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "flow_approvals_approvalId_key" ON "flow_approvals"("approvalId");
CREATE INDEX IF NOT EXISTS "flow_approvals_tenantId_resolvedAt_expiresAt_idx"
  ON "flow_approvals"("tenantId", "resolvedAt", "expiresAt");

ALTER TABLE "flow_connections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "flow_executions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "flow_approvals" ENABLE ROW LEVEL SECURITY;
