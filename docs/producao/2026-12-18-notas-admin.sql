-- Notas internas do painel do DreamClin (/admin): o que o admin anota sobre uma
-- clínica. Só acrescenta uma tabela, com RLS ligado e sem política: só o
-- servidor (Prisma) lê e grava.
-- Rodar antes do merge de feat/admin-console.

-- CreateTable
CREATE TABLE "admin_notes" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "authorEmail" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "admin_notes_tenantId_createdAt_idx" ON "admin_notes"("tenantId", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "admin_notes" ADD CONSTRAINT "admin_notes_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "admin_notes" ENABLE ROW LEVEL SECURITY;
