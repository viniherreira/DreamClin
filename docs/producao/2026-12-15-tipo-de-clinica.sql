-- Tipo de clínica (Odontologia ou Estética) e o conselho do profissional.
-- Só acrescenta: um tipo, uma coluna com valor padrão e quatro colunas vazias.
-- Todas as clínicas de hoje ficam em ODONTOLOGIA, então nada muda para elas.
-- Rodar antes do merge de feat/tipo-de-clinica.

DO $$ BEGIN
  CREATE TYPE "ClinicSegment" AS ENUM ('ODONTOLOGIA', 'ESTETICA');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "tenants"
  ADD COLUMN IF NOT EXISTS "segment" "ClinicSegment" NOT NULL DEFAULT 'ODONTOLOGIA';

ALTER TABLE "professionals"
  ADD COLUMN IF NOT EXISTS "council" text,
  ADD COLUMN IF NOT EXISTS "councilNumber" text,
  ADD COLUMN IF NOT EXISTS "councilUf" varchar(2);

ALTER TABLE "procedures"
  ADD COLUMN IF NOT EXISTS "segment" "ClinicSegment";

-- Conferir: todas em ODONTOLOGIA.
-- SELECT "segment", count(*) FROM "tenants" GROUP BY 1;
