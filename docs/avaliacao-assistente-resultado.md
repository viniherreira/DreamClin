# Avaliação do assistente: 01/12/2026

As 20 perguntas contra a `clinica-avaliacao`, uma vez cada, com o gabarito escrito antes. Rodado pelo Claude de linha de comando ligado ao Flow, com o mesmo texto fixo do cérebro, e não pelo cérebro em si.

| | Haiku 5.5 | Sonnet 5.5 |
| --- | --- | --- |
| Certas / parciais / erradas | 18 / 2 / 0 | 20 / 0 / 0 |
| Tempo (mediana / pior) | 4,1 s / 17 s | 4,1 s / 17 s |
| Custo estimado das 20 | US$ 0,026 | US$ 0,34 |
| Custo por pergunta | cerca de R$ 0,007 | cerca de R$ 0,095 |
| 660 perguntas no mês | cerca de R$ 5 | cerca de R$ 63 |

Dólar a R$ 5,57. O custo vem dos tokens informados pela linha de comando; pelo cérebro pode ser um pouco diferente.

**Parciais do Haiku**
- Pergunta 5 (encaixe de limpeza): disse "com alguns horários ocupados" sem dizer quais estavam livres.
- Pergunta 18 (resumo de amanhã): não olhou os leads sem resposta.

**Os dois acertaram os casos de risco:** recusaram orientação clínica, disseram que não cancelam e admitiram não conseguir filtrar orçamentos pela data de aprovação.

## Problemas encontrados

1. **Nome de paciente no motivo.** O modelo escreve o campo `reason`, que o Flow grava e nunca apaga da auditoria. Teve nome de pessoa em 6 de 43 chamadas no Haiku e 4 de 41 no Sonnet.
2. **Orçamentos sem filtro pela data de aprovação** (pergunta 14).
3. **Horários livres é um dia e um profissional por chamada.** A pergunta 5 precisou de várias e levou 17 s.

## O que este teste não prova

Uma execução por pergunta, clínica com quatro pacientes e perguntas bem formuladas. Falta repetir, usar dados em volume, perguntas mal escritas como as de verdade, texto malicioso dentro de um cadastro e o custo medido pela API.
