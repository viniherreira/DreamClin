-- Estética 2 e retornos: pacotes de sessões, antes e depois, consentimento de imagem,
-- revisão por procedimento e região no plano de tratamento.
-- Só acrescenta: colunas novas vazias e cinco tabelas novas, com RLS ligado. Nada existente muda.
-- Rodar antes do merge de feat/estetica-2.

-- AlterTable
ALTER TABLE "treatment_plan_items" ADD COLUMN     "region" TEXT;

-- AlterTable
ALTER TABLE "whatsapp_sessions" ADD COLUMN     "notifyReturn" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "upload_sessions" ADD COLUMN     "beforeAfter" JSONB;

-- AlterTable
ALTER TABLE "procedures" ADD COLUMN     "packageIntervalDays" INTEGER,
ADD COLUMN     "packagePrice" DECIMAL(10,2),
ADD COLUMN     "packageSessions" INTEGER,
ADD COLUMN     "packageValidityMonths" INTEGER,
ADD COLUMN     "reviewAfterDays" INTEGER;

-- AlterTable
ALTER TABLE "quote_items" ADD COLUMN     "packageIntervalDays" INTEGER,
ADD COLUMN     "packageSessions" INTEGER,
ADD COLUMN     "packageValidityMonths" INTEGER;

-- CreateTable
CREATE TABLE "patient_packages" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "quoteItemId" TEXT NOT NULL,
    "procedureId" TEXT,
    "name" TEXT NOT NULL,
    "sessions" INTEGER NOT NULL,
    "sessionPrice" DECIMAL(10,2) NOT NULL,
    "intervalDays" INTEGER,
    "boughtOn" DATE NOT NULL,
    "expiresOn" DATE,
    "missConsumes" BOOLEAN NOT NULL DEFAULT false,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "patient_packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "package_sessions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "packageId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "doneOn" DATE NOT NULL,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "package_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "before_after_photos" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "appointmentId" TEXT NOT NULL,
    "procedureId" TEXT,
    "angle" TEXT NOT NULL,
    "angleLabel" TEXT,
    "takenOn" DATE NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "before_after_photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "image_consents" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "image_consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "return_notices" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "procedureId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "dueOn" DATE NOT NULL,
    "sent" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "return_notices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "patient_packages_quoteItemId_key" ON "patient_packages"("quoteItemId");

-- CreateIndex
CREATE INDEX "patient_packages_tenantId_patientId_idx" ON "patient_packages"("tenantId", "patientId");

-- CreateIndex
CREATE INDEX "patient_packages_tenantId_quoteId_idx" ON "patient_packages"("tenantId", "quoteId");

-- CreateIndex
CREATE INDEX "package_sessions_tenantId_packageId_idx" ON "package_sessions"("tenantId", "packageId");

-- CreateIndex
CREATE UNIQUE INDEX "before_after_photos_fileId_key" ON "before_after_photos"("fileId");

-- CreateIndex
CREATE INDEX "before_after_photos_tenantId_patientId_takenOn_idx" ON "before_after_photos"("tenantId", "patientId", "takenOn");

-- CreateIndex
CREATE INDEX "image_consents_tenantId_patientId_idx" ON "image_consents"("tenantId", "patientId");

-- CreateIndex
CREATE INDEX "image_consents_documentId_idx" ON "image_consents"("documentId");

-- CreateIndex
CREATE UNIQUE INDEX "return_notices_tenantId_patientId_procedureId_kind_dueOn_key" ON "return_notices"("tenantId", "patientId", "procedureId", "kind", "dueOn");

-- AddForeignKey
ALTER TABLE "patient_packages" ADD CONSTRAINT "patient_packages_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_packages" ADD CONSTRAINT "patient_packages_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "package_sessions" ADD CONSTRAINT "package_sessions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "package_sessions" ADD CONSTRAINT "package_sessions_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "patient_packages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "before_after_photos" ADD CONSTRAINT "before_after_photos_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "before_after_photos" ADD CONSTRAINT "before_after_photos_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "before_after_photos" ADD CONSTRAINT "before_after_photos_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "patient_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "image_consents" ADD CONSTRAINT "image_consents_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "image_consents" ADD CONSTRAINT "image_consents_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "image_consents" ADD CONSTRAINT "image_consents_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "patient_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "return_notices" ADD CONSTRAINT "return_notices_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "return_notices" ADD CONSTRAINT "return_notices_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "patient_packages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "package_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "before_after_photos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "image_consents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "return_notices" ENABLE ROW LEVEL SECURITY;
