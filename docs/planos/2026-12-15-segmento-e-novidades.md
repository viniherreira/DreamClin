# Plano: tipo de clínica e novidades

Spec: `docs/specs/2026-12-15-segmento-e-novidades.md`. Uma branch e um PR por fase, na ordem.

## Em toda fase

1. Schema e `pnpm db:push` só no banco local.
2. SQL que só acrescenta em `docs/producao/AAAA-MM-DD-assunto.sql`, com RLS nas tabelas novas.
3. Testes: Vitest para as regras puras, `*.db.test.ts` para o banco, Playwright para os caminhos principais.
4. `npx next lint` em `apps/web`, `pnpm typecheck` na raiz e `next build`.
5. SQL na produção antes do merge, conferido com uma consulta.
6. Push, link do PR para o dono, resumo em português simples e Notion atualizado.

## Fases

| Fase | Branch | Entrega | Chave |
|---|---|---|---|
| F0 | `feat/tipo-de-clinica` | leitura, inventário, spec e plano | |
| F1 | `feat/tipo-de-clinica` | tipo no cadastro e em Configurações, textos, conselhos, catálogos | `TIPO_DE_CLINICA` |
| F2 | `feat/estetica-1` | ficha de avaliação, produtos e lotes, mapa de aplicação | `ESTETICA_FERRAMENTAS` |
| F3 | `feat/estetica-2` | pacotes, antes e depois, plano por itens, retornos por procedimento | `ESTETICA_FERRAMENTAS` |
| F4 | `feat/protese` | controle de prótese com o laboratório | `PROTESE` |
| F5 | `feat/indicacao` | indicação com link, quadro e recompensa | `INDICACAO` |
| F6 | `feat/reenvio-e-avaliacao` | reenvio da confirmação e avaliação no Google | `REENVIO_CONFIRMACAO`, `AVALIACAO_GOOGLE` |
| F7 | `feat/bloqueio-e-receita-saude` | bloqueio por inadimplência e Receita Saúde | `BLOQUEIO_INADIMPLENCIA`, `RECEITA_SAUDE` |

## F1 em passos

- [x] `Tenant.segment`, `Procedure.segment` e os três campos do conselho em `Professional`; SQL de produção.
- [x] `lib/segment.ts` com testes: funções por tipo, termos, conselhos, especialidades e catálogo.
- [x] Guardas: tela do outro tipo volta ao início com aviso; gravação do outro tipo é recusada.
- [x] Cadastro: a pergunta, o link do site com `segmento` e a conferência no servidor.
- [x] Ficha, plano, evolução e orçamento sem dente na Estética.
- [x] Profissionais: conselho, número, UF e especialidades por tipo.
- [x] Catálogo inicial, robôs e modelos por tipo, só para clínica nova.
- [x] Documentos, recibo, contrato e exemplos das telas.
- [x] Configurações › Tipo de clínica, só para o dono, com registro no histórico.
- [x] Teste: ir para Estética e voltar não perde nada; Odontologia continua idêntica.

## F2 em passos

- [x] Seis tabelas novas com RLS; SQL de produção em `docs/producao/2026-12-16-estetica-1.sql`.
- [x] `lib/aesthetic.ts` com testes: saldo em centésimos, validade depois de aberto, avisos, regiões e texto da evolução.
- [x] Ficha de avaliação com histórico e alertas no topo da ficha e na janela do agendamento.
- [x] Produtos e lotes, com avisos, descarte, "quem recebeu" e conta a pagar da compra.
- [x] Mapa de aplicação: desenhos próprios, rascunho que salva sozinho, comparação, PDF e conclusão com baixa do lote.
- [x] Exportação dos dados do paciente leva avaliações e mapas; primeiros passos ganham "Cadastrar seus produtos e lotes".
- [x] Região no item do orçamento: feita na F3, junto com o plano por itens.

## F3 em passos

- [x] Cinco tabelas novas com RLS e colunas vazias; SQL de produção em `docs/producao/2026-12-16-estetica-2.sql`.
- [x] Pacotes: venda no orçamento, saldo na ficha, sessão ligada sozinha na agenda, sem cobrança nova, regra da falta e avisos no Retorno.
- [x] Retornos por procedimento, nos dois tipos: "Revisão da toxina" e "Hora de reaplicar o preenchimento".
- [x] Aviso de retorno pelo WhatsApp, desligado até a clínica ligar e a Meta aprovar. Só para quem compareceu; nunca duas vezes (`return_notices`).
- [x] Plano por itens com região e ordem, que vira orçamento.
- [x] Antes e depois: câmera com guia, envio pelo celular, comparação, duas autorizações e exportação travada no servidor.
- [x] Exportação dos dados do paciente leva pacotes, planos e autorizações; anonimizar retira a autorização de divulgação.

## F4 em passos

- [x] Duas tabelas novas com RLS, tipo "Laboratório" no cadastro de fornecedores e anexo ligado ao pedido; SQL de produção em `docs/producao/2026-12-17-protese.sql`.
- [x] `lib/prosthetics.ts` com testes: etapas, atraso, idas ao laboratório, relatório e sugestão do trabalho pelo nome.
- [x] Quadro em `/proteses` com seis etapas, filtros, cartão vermelho no atraso e histórico de cada ida, com o prazo dela.
- [x] Pedido aberto pela ficha, pelo odontograma ou pelo item do orçamento aprovado, já preenchido.
- [x] Instalação ligada à agenda: marcar move o cartão, comparecer instala, falta ou cancelamento devolve. A etapa é lida do agendamento, sem gravar nada.
- [x] Custo vira conta a pagar, sem o nome do paciente na descrição. Relatório por laboratório com planilha.
- [x] "Sua prótese chegou" pelo WhatsApp, só por clique, depois que a Meta aprovar o texto. Uma vez a cada volta.
- [x] Escaneamento 3D entra compactado em ZIP, até 10 MB. STL e PLY soltos ficam de fora por enquanto.

## F5 em passos

- [x] Duas tabelas novas com RLS, chave do link no paciente e motivo "Recompensa" na carteira; SQL de produção em `docs/producao/2026-12-18-indicacao.sql`.
- [x] `lib/referrals.ts` com testes: etapa pelos fatos, recompensa, origem "Indicação" e relatório.
- [x] Cadastro com origem "Indicação" pede quem indicou: paciente ou nome livre. Na edição, só lembra.
- [x] Quadro em `/indicacoes` nos dois tipos de clínica. A etapa anda sozinha, só para a frente; "Recompensada" é sempre a recepção.
- [x] Recompensa única por indicação. O crédito entra na carteira sem mexer no caixa; dono e administrador desfazem um engano enquanto o crédito não foi usado.
- [x] Link `/indicacao/<token>`: vai para o agendamento online; sem ele, vira lead no CRM; sem os dois, mostra o telefone. Abrir não grava nada.
- [x] Quem já é paciente e quem abre o próprio link não contam como indicação.
- [x] Relatório por período com planilha, conversão, valores só para quem vê o financeiro, e quem mais indica.
- [x] "Agradecer pelo WhatsApp", só por clique, uma vez por indicação, depois que a Meta aprovar o texto. Não diz quem foi indicado.
- [x] Exportação e anonimização do paciente cobrem a indicação.

## F6 em passos

- [x] Colunas e duas tabelas novas com RLS; SQL de produção em `docs/producao/2026-12-18-reenvio-e-avaliacao.sql`. Tudo nasce desligado.
- [x] `lib/confirmation-resend.ts` com testes: até três reenvios, cada um com a sua hora, só das 8h às 20h, nunca colados em outra mensagem.
- [x] Rotina no relógio do Supabase. A reserva única por consulta, horário e reenvio impede mensagem repetida.
- [x] Para quando o paciente toca num botão, escreve qualquer coisa, ou quando a consulta é confirmada, cancelada ou remarcada. O texto do paciente não é copiado.
- [x] Reenvio não conta como o lembrete de 1 dia antes.
- [x] Confirmações mostra cada reenvio com a situação e o motivo da falha; Canais mostra quantos saíram no mês.
- [x] Link do Google por unidade, com ajuda para achar. Só aceita endereço do Google.
- [x] Convite sozinho, X horas depois do atendimento, ou pelo botão "Pedir avaliação". Um por paciente a cada N meses; nunca para falta, cancelamento ou quem pediu para parar.
- [x] O convite vai para todos os atendidos: filtrar só os satisfeitos é contra as regras do Google.
- [x] Relatório de convites por unidade em Relatórios da agenda, e convites na exportação do paciente.

## F7 em passos

- [x] `lib/financeiro/debt-block.ts` com testes: três pendências, quatro níveis, vale o mais duro.
- [x] Regras em Configurações › Financeiro › Regras, grupo "Pendências ao agendar".
- [x] Trava ao criar o agendamento e ao trocar o paciente, conferida no servidor. Agendar com pendência fica no histórico.
- [x] Pedido de liberação pela janela do agendamento, respondido em Financeiro › Liberações, gasto junto com o agendamento.
- [x] Agendamento online para sem dizer o motivo.
- [x] Selo financeiro na ficha e na janela do agendamento, com as contas e a cobrança pelo WhatsApp.
- [x] Formato do Receita Saúde confirmado no manual 2.1 da Receita Federal; fonte na spec.
- [x] Relatório com o que entra, o que fica de fora e o arquivo, em partes de até 1000 linhas.
- [x] CPF do profissional cifrado, incluído na troca da chave de criptografia. SQL em `docs/producao/2026-12-18-receita-saude.sql`.
- [x] `FEATURE_NEEDS` em `lib/products.ts`.

## Tarefas do dono

- [x] Liberar as quatro chaves que já estavam prontas (feito em 15/12/2026).
- [ ] Cadastrar a forma de pagamento na Meta. Em 30 dias, 145 de 167 lembretes falharam.
- [ ] Decidir sobre a verificação em duas etapas, que depende do plano pago do Clerk.
- [ ] Dizer quais clínicas existentes são de Estética. A lista vai pelo chat, porque o repositório é público.
- [x] Juntar a branch `chore/dividir-configuracoes` antes do PR da F1. Em 18/12/2026, ela e as fases F1 a F4 já estavam no `main`.
