-- Reenvio da confirmação e convite de avaliação no Google (F6 do tipo de clínica).
-- Só acrescenta: colunas vazias ou com valor padrão e duas tabelas, com RLS ligado.
-- Tudo nasce desligado: nenhuma clínica passa a mandar mensagem por causa deste script.
-- Rodar antes do merge de feat/reenvio-e-avaliacao.

-- AlterTable
ALTER TABLE "whatsapp_messages" ADD COLUMN     "resendStep" INTEGER;

-- AlterTable
ALTER TABLE "whatsapp_sessions" ADD COLUMN     "notifyReview" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "resendRules" JSONB,
ADD COLUMN     "reviewAfterHours" INTEGER NOT NULL DEFAULT 3,
ADD COLUMN     "reviewEveryMonths" INTEGER NOT NULL DEFAULT 6;

-- AlterTable
ALTER TABLE "clinic_units" ADD COLUMN     "googleReviewUrl" TEXT;

-- CreateTable
CREATE TABLE "confirmation_resends" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "appointmentId" TEXT NOT NULL,
    "startTime" TIMESTAMP(3) NOT NULL,
    "step" INTEGER NOT NULL,
    "sent" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "confirmation_resends_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_invites" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "appointmentId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sent" BOOLEAN NOT NULL DEFAULT false,
    "messageId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_invites_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "confirmation_resends_tenantId_createdAt_idx" ON "confirmation_resends"("tenantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "confirmation_resends_appointmentId_startTime_step_key" ON "confirmation_resends"("appointmentId", "startTime", "step");

-- CreateIndex
CREATE UNIQUE INDEX "review_invites_appointmentId_key" ON "review_invites"("appointmentId");

-- CreateIndex
CREATE INDEX "review_invites_tenantId_createdAt_idx" ON "review_invites"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "review_invites_tenantId_patientId_createdAt_idx" ON "review_invites"("tenantId", "patientId", "createdAt");

-- AddForeignKey
ALTER TABLE "confirmation_resends" ADD CONSTRAINT "confirmation_resends_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "confirmation_resends" ADD CONSTRAINT "confirmation_resends_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "appointments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_invites" ADD CONSTRAINT "review_invites_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_invites" ADD CONSTRAINT "review_invites_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_invites" ADD CONSTRAINT "review_invites_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "appointments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "confirmation_resends" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "review_invites" ENABLE ROW LEVEL SECURITY;
