-- Revisão do financeiro (10/12/2026): conferência dos dados antigos.
--
-- As partes 1 a 3 só LEEM. A parte 4 é uma proposta de correção e está toda
-- comentada: NÃO RODAR SEM O PODE DO DONO.
--
-- O problema: desde o começo do módulo de orçamentos (25/06/2026) o desconto
-- geral era gravado errado. A tela mandava o número simples ("10" para 10%,
-- "150.5" para R$ 150,50) e o servidor passava pelo parseBRL, que tira tudo que
-- não é dígito e divide por 100:
--   10%        -> 0,10%      (100 vezes menor)
--   12.5%      -> 1,25%      (10 vezes menor)
--   R$ 150     -> R$ 1,50    (100 vezes menor)
--   R$ 150,50  -> R$ 15,05   (10 vezes menor: "150.5" vira "1505")
--   R$ 150,55  -> R$ 150,55  (certo por acaso: duas casas)
-- E cada edição do rascunho dividia de novo o valor já errado.
-- O subtotal e o total gravados batem com o desconto errado: o paciente viu e
-- aprovou o total com quase nenhum desconto, e as parcelas e títulos do
-- financeiro foram criados com esse total.
--
-- Troque :DIA_DO_DEPLOY pela data em que a correção entrou na produção.

-- 1. Quantos orçamentos têm desconto geral, por clínica e situação.
SELECT q."tenantId",
       t."name"                                   AS clinica,
       q."status",
       q."discountType",
       count(*)                                   AS orcamentos,
       sum(q."subtotal" - q."total")              AS desconto_gravado_reais
FROM "quotes" q
JOIN "tenants" t ON t."id" = q."tenantId"
WHERE q."discountValue" > 0
  AND q."createdAt" < :DIA_DO_DEPLOY
GROUP BY q."tenantId", t."name", q."status", q."discountType"
ORDER BY t."name", q."status", q."discountType";

-- 2. A lista para revisão, com os valores que a pessoa pode ter digitado.
--    "candidato_x100" é o valor se ela digitou número inteiro; "candidato_x10",
--    se digitou uma casa decimal. Não dá para saber qual pelo banco.
--    "editado_depois" = o rascunho pode ter sido salvo mais de uma vez (dividido de novo).
SELECT q."tenantId",
       q."id",
       q."number",
       q."status",
       q."discountType",
       q."discountValue"                          AS gravado,
       q."discountValue" * 100                    AS candidato_x100,
       q."discountValue" * 10                     AS candidato_x10,
       q."subtotal",
       q."total",
       q."createdAt",
       q."updatedAt",
       (q."updatedAt" > q."createdAt" + interval '1 minute') AS editado_depois,
       EXISTS (SELECT 1 FROM "financial_titles" ft WHERE ft."tenantId" = q."tenantId" AND ft."quoteId" = q."id") AS tem_titulos,
       EXISTS (SELECT 1 FROM "payments" p WHERE p."tenantId" = q."tenantId" AND p."quoteId" = q."id") AS tem_pagamento
FROM "quotes" q
WHERE q."discountValue" > 0
  AND q."createdAt" < :DIA_DO_DEPLOY
ORDER BY q."tenantId", q."number";

-- 3. Orçamentos aprovados em que as parcelas vivas somam menos que o total.
--    Antes da correção, a migração do financeiro recriava essa diferença
--    (parcela cancelada voltava). Agora ela fica como está. Conferir se é
--    cancelamento de propósito ou orçamento aprovado pelo link público que só
--    tem o título de um pagamento feito antes da aprovação (sem as parcelas).
SELECT q."tenantId",
       q."id",
       q."number",
       q."total",
       COALESCE(sum(ft."amount") FILTER (WHERE ft."status" <> 'CANCELLED'), 0) AS parcelas_vivas,
       count(ft."id") FILTER (WHERE ft."status" = 'CANCELLED')                AS parcelas_canceladas
FROM "quotes" q
JOIN "financial_titles" ft ON ft."tenantId" = q."tenantId" AND ft."quoteId" = q."id"
WHERE q."status" = 'ACCEPTED'
GROUP BY q."tenantId", q."id", q."number", q."total"
HAVING COALESCE(sum(ft."amount") FILTER (WHERE ft."status" <> 'CANCELLED'), 0) < q."total"
ORDER BY q."tenantId", q."number";

-- 4. PROPOSTA DE CORREÇÃO. NÃO RODAR SEM O PODE DO DONO.
--
-- Multiplicar tudo por 100 às cegas é errado: quem digitou com uma casa
-- decimal (12.5% ou R$ 150,50) ficaria com 10 vezes mais desconto, quem digitou
-- duas casas (R$ 150,55) ficaria com 100 vezes mais, e rascunho editado foi
-- dividido mais de uma vez. Além disso, mudar o desconto muda o total que o
-- paciente viu e aprovou.
--
-- Por isso a proposta só toca o grupo mais seguro e que ninguém aprovou ainda:
--   - porcentagem, rascunho (DRAFT), nunca editado depois de criado;
--   - valor gravado com no máximo duas casas e entre 0,01 e 1,00
--     (vindo de 1% a 100% digitado como número inteiro);
--   - sem título no financeiro e sem pagamento.
-- Mesmo nesse grupo, "0,15" pode ter vindo de 15% ou de 1,5%. Por isso a
-- recomendação é avisar a clínica e deixar ela abrir e salvar o rascunho de
-- novo (agora salva certo), em vez de rodar o UPDATE.
-- Orçamentos enviados, aprovados, com título ou com pagamento: só revisão
-- manual com a clínica, um a um.
--
-- BEGIN;
-- UPDATE "quotes" q
-- SET "discountValue" = q."discountValue" * 100,
--     "total" = GREATEST(0, round(q."subtotal" - q."subtotal" * q."discountValue", 2))
-- WHERE q."discountType" = 'PERCENT'
--   AND q."status" = 'DRAFT'
--   AND q."createdAt" < :DIA_DO_DEPLOY
--   AND q."updatedAt" <= q."createdAt" + interval '1 minute'
--   AND q."discountValue" BETWEEN 0.01 AND 1.00
--   AND NOT EXISTS (SELECT 1 FROM "financial_titles" ft WHERE ft."tenantId" = q."tenantId" AND ft."quoteId" = q."id")
--   AND NOT EXISTS (SELECT 1 FROM "payments" p WHERE p."tenantId" = q."tenantId" AND p."quoteId" = q."id");
-- -- Conferir o número de linhas antes do COMMIT. Se não bater com a parte 2, ROLLBACK.
-- COMMIT;
