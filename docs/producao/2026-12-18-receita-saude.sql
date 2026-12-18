-- Receita Saúde (F7 do tipo de clínica): CPF, ocupação e registro do profissional.
-- Só acrescenta três colunas vazias. O CPF entra cifrado pelo sistema.
-- O bloqueio por pendência não precisa de SQL: as regras ficam em tenants.settings.
-- Rodar antes do merge de feat/bloqueio-e-receita-saude.

SET LOCAL lock_timeout = '5s';

-- AlterTable
ALTER TABLE "professionals" ADD COLUMN     "cpf" TEXT,
ADD COLUMN     "healthOccupation" VARCHAR(3),
ADD COLUMN     "healthRegistry" VARCHAR(15);
