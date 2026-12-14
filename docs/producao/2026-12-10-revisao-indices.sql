-- Revisão de dados: índices por paciente em agendamentos, conversas e orçamentos.
-- Banco de produção (Supabase). Só acrescenta índices; nenhum dado muda.
--
-- Rodado na produção em 14/12/2026: os 3 criados e válidos.
--
-- IMPORTANTE: CREATE INDEX CONCURRENTLY não roda dentro de transação.
-- Rode CADA comando abaixo SEPARADO (um por vez), sem BEGIN/COMMIT em volta.
-- Os nomes seguem o padrão do Prisma, para o schema.prisma bater com o banco.

-- 1) Agendamentos do paciente, por data (ficha do paciente, retorno, histórico).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "appointments_tenantId_patientId_startTime_idx" ON "appointments"("tenantId", "patientId", "startTime");

-- 2) Conversas do paciente (ficha do paciente, ligar conversa).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "conversations_tenantId_patientId_idx" ON "conversations"("tenantId", "patientId");

-- 3) Orçamentos do paciente (ficha do paciente, itens do orçamento na agenda).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "quotes_tenantId_patientId_idx" ON "quotes"("tenantId", "patientId");

-- Conferência: devem aparecer as 3 linhas. Se um índice ficou inválido
-- (CONCURRENTLY interrompido), indisvalid aparece false: apague só ele e rode de novo.
SELECT i.indexname, i.tablename, x.indisvalid
FROM pg_indexes i
JOIN pg_class c ON c.relname = i.indexname
JOIN pg_index x ON x.indexrelid = c.oid
WHERE i.indexname IN (
  'appointments_tenantId_patientId_startTime_idx',
  'conversations_tenantId_patientId_idx',
  'quotes_tenantId_patientId_idx'
)
ORDER BY i.indexname;
