-- Prótese com o laboratório (F4 do tipo de clínica): pedidos, histórico de etapas,
-- anexo ligado ao pedido e o tipo "Laboratório" no cadastro de clientes e fornecedores.
-- Só acrescenta: um valor novo na lista, uma coluna vazia e duas tabelas, com RLS ligado.
-- Rodar antes do merge de feat/protese.

-- AlterEnum
ALTER TYPE "FinContactKind" ADD VALUE 'LAB';

-- AlterTable
ALTER TABLE "patient_files" ADD COLUMN     "prostheticOrderId" TEXT;

-- CreateTable
CREATE TABLE "prosthetic_orders" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "professionalId" TEXT NOT NULL,
    "labId" TEXT,
    "quoteItemId" TEXT,
    "teeth" INTEGER[],
    "workType" TEXT NOT NULL,
    "workLabel" TEXT,
    "material" TEXT,
    "shade" TEXT,
    "dueOn" DATE,
    "notes" TEXT,
    "stage" TEXT NOT NULL DEFAULT 'TO_SEND',
    "installAppointmentId" TEXT,
    "cost" DECIMAL(10,2),
    "titleId" TEXT,
    "notifiedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prosthetic_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prosthetic_stages" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "onDay" DATE NOT NULL,
    "dueOn" DATE,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prosthetic_stages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "prosthetic_orders_tenantId_stage_idx" ON "prosthetic_orders"("tenantId", "stage");

-- CreateIndex
CREATE INDEX "prosthetic_orders_tenantId_patientId_idx" ON "prosthetic_orders"("tenantId", "patientId");

-- CreateIndex
CREATE INDEX "prosthetic_orders_tenantId_labId_idx" ON "prosthetic_orders"("tenantId", "labId");

-- CreateIndex
CREATE INDEX "prosthetic_orders_installAppointmentId_idx" ON "prosthetic_orders"("installAppointmentId");

-- CreateIndex
CREATE INDEX "prosthetic_stages_tenantId_orderId_createdAt_idx" ON "prosthetic_stages"("tenantId", "orderId", "createdAt");

-- CreateIndex
CREATE INDEX "patient_files_prostheticOrderId_idx" ON "patient_files"("prostheticOrderId");

-- AddForeignKey
ALTER TABLE "patient_files" ADD CONSTRAINT "patient_files_prostheticOrderId_fkey" FOREIGN KEY ("prostheticOrderId") REFERENCES "prosthetic_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prosthetic_orders" ADD CONSTRAINT "prosthetic_orders_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prosthetic_orders" ADD CONSTRAINT "prosthetic_orders_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prosthetic_orders" ADD CONSTRAINT "prosthetic_orders_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "professionals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prosthetic_orders" ADD CONSTRAINT "prosthetic_orders_labId_fkey" FOREIGN KEY ("labId") REFERENCES "fin_contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prosthetic_stages" ADD CONSTRAINT "prosthetic_stages_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prosthetic_stages" ADD CONSTRAINT "prosthetic_stages_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "prosthetic_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "prosthetic_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "prosthetic_stages" ENABLE ROW LEVEL SECURITY;
