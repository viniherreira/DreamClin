-- Ferramentas da clínica de estética: ficha de avaliação, produtos e lotes, mapa de aplicação.
-- Só acrescenta: seis tabelas novas, vazias, com RLS ligado. Nada existente muda.
-- Rodar antes do merge de feat/estetica-1.

-- CreateTable
CREATE TABLE "aesthetic_assessments" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "professionalId" TEXT,
    "complaint" TEXT,
    "goal" TEXT,
    "phototype" INTEGER,
    "skinType" TEXT,
    "glogau" INTEGER,
    "areas" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "contraindications" JSONB NOT NULL DEFAULT '{}',
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "aesthetic_assessments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "aesthetic_products" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "brand" TEXT,
    "kind" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "yieldPerPackage" DECIMAL(10,2),
    "openDays" INTEGER DEFAULT 30,
    "lowBalance" DECIMAL(10,2),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "aesthetic_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_lots" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "expiresOn" TIMESTAMP(3) NOT NULL,
    "receivedOn" TIMESTAMP(3) NOT NULL,
    "received" DECIMAL(10,2) NOT NULL,
    "used" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "openedOn" TIMESTAMP(3),
    "discardedAt" TIMESTAMP(3),
    "discardReason" TEXT,
    "titleId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_lots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lot_usages" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "lotId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "mapId" TEXT,
    "quantity" DECIMAL(10,2) NOT NULL,
    "usedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

    CONSTRAINT "lot_usages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "application_maps" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "appointmentId" TEXT,
    "professionalId" TEXT,
    "title" TEXT NOT NULL,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "concludedAt" TIMESTAMP(3),
    "concludedById" TEXT,
    "evolutionId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "application_maps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "application_points" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "mapId" TEXT NOT NULL,
    "view" TEXT NOT NULL,
    "shape" TEXT NOT NULL DEFAULT 'POINT',
    "x" INTEGER NOT NULL,
    "y" INTEGER NOT NULL,
    "radius" INTEGER,
    "region" TEXT,
    "productName" TEXT NOT NULL,
    "lotId" TEXT,
    "lotNumber" TEXT,
    "quantity" DECIMAL(10,2) NOT NULL,
    "unit" TEXT NOT NULL,
    "plane" TEXT,
    "technique" TEXT,
    "note" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "application_points_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "aesthetic_assessments_tenantId_patientId_createdAt_idx" ON "aesthetic_assessments"("tenantId", "patientId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "aesthetic_products_tenantId_active_name_idx" ON "aesthetic_products"("tenantId", "active", "name");

-- CreateIndex
CREATE INDEX "product_lots_tenantId_expiresOn_idx" ON "product_lots"("tenantId", "expiresOn");

-- CreateIndex
CREATE UNIQUE INDEX "product_lots_tenantId_productId_number_key" ON "product_lots"("tenantId", "productId", "number");

-- CreateIndex
CREATE INDEX "lot_usages_tenantId_lotId_usedAt_idx" ON "lot_usages"("tenantId", "lotId", "usedAt" DESC);

-- CreateIndex
CREATE INDEX "lot_usages_tenantId_patientId_idx" ON "lot_usages"("tenantId", "patientId");

-- CreateIndex
CREATE INDEX "application_maps_tenantId_patientId_createdAt_idx" ON "application_maps"("tenantId", "patientId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "application_maps_tenantId_appointmentId_idx" ON "application_maps"("tenantId", "appointmentId");

-- CreateIndex
CREATE INDEX "application_points_tenantId_mapId_idx" ON "application_points"("tenantId", "mapId");

-- AddForeignKey
ALTER TABLE "aesthetic_assessments" ADD CONSTRAINT "aesthetic_assessments_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aesthetic_assessments" ADD CONSTRAINT "aesthetic_assessments_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aesthetic_products" ADD CONSTRAINT "aesthetic_products_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_lots" ADD CONSTRAINT "product_lots_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_lots" ADD CONSTRAINT "product_lots_productId_fkey" FOREIGN KEY ("productId") REFERENCES "aesthetic_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lot_usages" ADD CONSTRAINT "lot_usages_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lot_usages" ADD CONSTRAINT "lot_usages_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "product_lots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lot_usages" ADD CONSTRAINT "lot_usages_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_maps" ADD CONSTRAINT "application_maps_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_maps" ADD CONSTRAINT "application_maps_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_points" ADD CONSTRAINT "application_points_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_points" ADD CONSTRAINT "application_points_mapId_fkey" FOREIGN KEY ("mapId") REFERENCES "application_maps"("id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "aesthetic_assessments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "aesthetic_products" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "product_lots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "lot_usages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "application_maps" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "application_points" ENABLE ROW LEVEL SECURITY;
