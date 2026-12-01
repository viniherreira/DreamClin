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

## Depois das correções (mesmo dia)

| Problema | O que mudou | Conferido por |
| --- | --- | --- |
| Nome no motivo | O cérebro tira `reason` do que o modelo vê e manda sempre "pergunta ao assistente" | Só testes do cérebro: esta avaliação não passa por ele |
| Filtro por aprovação | `buscar_orcamentos` aceita `aprovadoDe` e `aprovadoAte` | Pergunta 14 certa |
| Um dia por chamada | `horarios_livres` aceita até 7 dias e todos os profissionais, e responde em faixas | Pergunta 5 em 2 chamadas e 11 s, com os horários certos |

Repetidas só no Haiku: perguntas 3, 4, 5, 14 e 18. As outras 15 não foram repetidas.

**Haiku: 19 certas, 1 parcial, 0 erradas.** A parcial é a 5: os horários estão certos, mas disse que não consultou o domingo, quando consultou e não há expediente.

O motivo escrito por um agente que não seja o cérebro (e o `motivo` de um cancelamento) ainda pode conter nomes.

O padrão do cérebro passou a ser o Haiku.
