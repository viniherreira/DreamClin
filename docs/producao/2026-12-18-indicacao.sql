-- Controle de indicação (F5 do tipo de clínica): quem indicou quem, a recompensa,
-- a chave do link de cada paciente e o motivo "Recompensa" na carteira.
-- Só acrescenta: um valor novo na lista, uma coluna vazia e duas tabelas, com RLS ligado.
-- Rodar antes do merge de feat/indicacao.

-- AlterEnum
ALTER TYPE "WalletReason" ADD VALUE 'REWARD';

-- AlterTable
ALTER TABLE "patients" ADD COLUMN     "referralToken" TEXT;

-- CreateTable
CREATE TABLE "referrals" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "referrerId" TEXT,
    "referrerName" TEXT,
    "patientId" TEXT,
    "leadId" TEXT,
    "source" TEXT NOT NULL DEFAULT 'FORM',
    "stage" TEXT NOT NULL DEFAULT 'RECEIVED',
    "stageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "thankedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "referrals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referral_rewards" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "referralId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "amount" DECIMAL(10,2),
    "note" TEXT,
    "walletEntryId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "referral_rewards_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "referrals_patientId_key" ON "referrals"("patientId");

-- CreateIndex
CREATE UNIQUE INDEX "referrals_leadId_key" ON "referrals"("leadId");

-- CreateIndex
CREATE INDEX "referrals_tenantId_stage_idx" ON "referrals"("tenantId", "stage");

-- CreateIndex
CREATE INDEX "referrals_tenantId_createdAt_idx" ON "referrals"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "referrals_tenantId_referrerId_idx" ON "referrals"("tenantId", "referrerId");

-- CreateIndex
CREATE UNIQUE INDEX "referral_rewards_referralId_key" ON "referral_rewards"("referralId");

-- CreateIndex
CREATE INDEX "referral_rewards_tenantId_createdAt_idx" ON "referral_rewards"("tenantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "patients_referralToken_key" ON "patients"("referralToken");

-- AddForeignKey
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_referrerId_fkey" FOREIGN KEY ("referrerId") REFERENCES "patients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral_rewards" ADD CONSTRAINT "referral_rewards_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral_rewards" ADD CONSTRAINT "referral_rewards_referralId_fkey" FOREIGN KEY ("referralId") REFERENCES "referrals"("id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "referrals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "referral_rewards" ENABLE ROW LEVEL SECURITY;
