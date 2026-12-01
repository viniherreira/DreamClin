# Conector do Flow: design

Data: 30/11/2026 · Status: desenho aprovado em conversa, aguardando revisão escrita

## 1. Objetivo

Deixar um agente de IA fazer o trabalho de agenda da secretaria **pelo Flow**, o produto da IDEON que confere permissões e limites, pede aprovação humana, bloqueia repetição e registra tudo. O agente nunca fala direto com o DreamClin. O DreamClin implementa o contrato de conector do Flow (`docs/connector-protocol.md` no repositório do Flow).

**Pronto quando:** numa clínica de teste, um agente externo conectado por MCP consulta horários, marca, remarca, confirma e cancela; o pedido que exige aprovação aparece como aviso no DreamClin, e o dono decide no painel do Flow.

**Depende de:** duas mudanças no Flow (`describe` e `approval.resolved`) e do Flow publicado para valer em produção.

## 2. Fora do escopo

Mensagem ao paciente, cadastrar paciente, ativação pelo próprio dono, o assistente da `feat/ia`, atendimento por WhatsApp e agendamento recorrente.

## 3. Ligar e desligar

- Variáveis: `FLOW_URL`, `FLOW_CONNECTOR_KEY` e `FLOW_SIGNING_SECRET`. **Sem as três, as rotas respondem 404 e nada muda na tela.**
- Por clínica: `tsx scripts/flow-enable.ts <slug>` cria a conta no Flow (`POST /v1/connector/accounts`, com `external_ref = tenant.id`), grava a ligação e mostra a chave admin **uma vez**, sem guardá-la. `--off` desliga.
- Clínica sem ligação ativa recusa qualquer execução.

**Só clínica de teste com dados fictícios nesta versão.** A busca de paciente entrega nomes ao agente, e o agente externo os manda ao provedor do modelo. Antes de ligar uma clínica real é preciso rever a LGPD (aviso, contrato com o operador) e o termo da clínica.

## 4. Banco

Três tabelas novas, todas com `tenantId`, com RLS. O conector lê por `getTenantClient`; as exceções, com `tenantId` explícito, são as transações e a busca da `actionId`, que precisa enxergar a de outra clínica para recusá-la. O SQL vai em `docs/producao/`, como as outras mudanças.

| Tabela | Campos | Para quê |
| --- | --- | --- |
| `flow_connections` | `tenantId` (único), `accountId` (único), `disabledAt`, `createdAt` | Ligação da clínica com o Flow |
| `flow_executions` | `tenantId`, `actionId` (único), `response` (JSON), `createdAt` | Não repetir a mesma ação |
| `flow_approvals` | `tenantId`, `approvalId` (único), `expiresAt`, `resolvedAt` | A faixa de pedidos pendentes |

`flow_executions.response` guarda só o que já voltou ao Flow, sem nome nem telefone.

## 5. Rotas

`/api/flow/manifest`, `/api/flow/execute`, `/api/flow/events` e `/api/flow/describe`. No Flow, o `base_url` do conector é `https://<site>/api`.

- Entram na lista pública do `middleware.ts` uma a uma, não por `/api/flow(.*)`.
- Cada uma confere `Flow-Signature` (`t=<unix>,v1=<hex>`, HMAC-SHA256 de `"<t>.<corpo>"`), com comparação em tempo constante e tolerância de 5 minutos.
- `external_ref` leva ao `tenantId`. Todo acesso ao banco usa o cliente do tenant.
- Corpo acima de 100 KB é recusado.

## 6. Ferramentas

Datas e horas são **de parede**, como o banco já guarda (`lib/tz.ts`): "14:00" vira 14:00Z, montado com `Date.UTC`, nunca com o fuso do servidor.

| Ferramenta | Tipo | Argumentos | Devolve (`data`) |
| --- | --- | --- | --- |
| `listar_profissionais` | leitura | — | `id`, nome, unidades |
| `listar_procedimentos` | leitura | — | `id`, nome, duração em minutos |
| `agenda_do_dia` | leitura | `data`, `profissionalId?` | até 100 de `id`, hora, fim, paciente (`id`, nome), profissional, procedimento, unidade, situação; sem cancelados |
| `buscar_paciente` | leitura | `nome` (mínimo 3 letras) | até 10 de `id`, nome, número |
| `horarios_livres` | leitura | `data`, `ate?` (até 7 dias), `profissionalId?`, `procedimentoId?`, `unidadeId?` | um dia e um profissional: horários "HH:mm"; senão, por dia e profissional, em faixas livres |
| `agendamentos_do_paciente` | leitura | `pacienteId` | futuros: `id`, data, hora, profissional, situação |
| `criar_agendamento` | ação | `pacienteId`, `profissionalId`, `data`, `hora`, `procedimentoId?`, `unidadeId?` | `id` |
| `remarcar_agendamento` | ação | `agendamentoId`, `data`, `hora` | `id` |
| `confirmar_agendamento` | ação | `agendamentoId` | `id` |
| `cancelar_agendamento` | ação | `agendamentoId`, `motivo?` | `id` |

- Cada propriedade tem `title` em português, e cada descrição é escrita para a pessoa que aprova.
- Telefone, CPF, e-mail e prontuário nunca saem.
- `agenda_do_dia` entrega ao agente os nomes de todos os pacientes do dia de uma vez. Pesa na revisão de LGPD antes de uma clínica real.
- Com `on_behalf_of`, o conector confere o usuário e o cargo no próprio banco. `faturamento`, `saldo_devedor`, `buscar_orcamentos` e `listar_leads` exigem a pessoa (ver `2026-12-01-assistente-da-equipe-design.md`).
- `summary` sem nome: "Agendamento criado para 02/12 às 14:00".
- `buscar_paciente.nome` leva `x-flow-no-store`: o Flow entrega o nome ao conector, mas grava `(não gravado)`.
- `unidadeId` é obrigatório quando a clínica tem mais de uma unidade.

### Regras

As mesmas da tela, mais estritas:

- assinatura em dia (`writeBlocked`);
- **nunca faz encaixe**, mesmo com `allowOverlap` ligado;
- dentro do expediente, fora do almoço e de horário bloqueado;
- nada no passado;
- o expediente é o da escala por dia (folgas e plantões), e feriado bloqueado vale como na tela;
- confirmar, remarcar e cancelar só agendamento futuro em `SCHEDULED`, `CONFIRMED` ou `RESCHEDULED`;
- remarcar não muda a situação, como o arrastar da agenda;
- **não envia WhatsApp** na hora. Os lembretes automáticos da clínica valem para o que o agente marcar;
- avisa o CRM (`notifyCrm`) como a tela;
- `createdById` e `updatedById` ficam nulos.

Códigos de erro: `slot_taken`, `blocked_slot`, `outside_hours`, `past_time`, `not_found`, `invalid_state`, `subscription_blocked`, `unit_required`, `not_enabled`, `holiday`.

### Sem repetir

Numa transação: trava por profissional (`pg_advisory_xact_lock`), grava `flow_executions` com o `actionId`, confere, escreve o agendamento e grava a resposta. Se o `actionId` já existe, devolve a resposta guardada. Assim uma queda no meio não deixa agendamento sem registro.

A trava protege agente contra agente. Entre o agente e uma pessoa na tela, a corrida continua como já é hoje entre duas pessoas.

## 7. Código compartilhado com a agenda

As conferências de conflito e de bloqueio saem de `app/(app)/agenda/actions.ts` para `lib/agenda-booking.ts`, usado pela tela e pelo conector. A mudança não altera o comportamento da tela e entra num commit próprio, com testes antes.

## 8. Aviso e painel

- `POST /api/flow/events`: `approval.requested` grava em `flow_approvals`; `approval.resolved` marca `resolvedAt`. Um pedido atrasado não reabre o que já foi resolvido. `id` repetido não duplica nada.
- Faixa no topo da gestão, só para `OWNER` e `ADMIN`, com a quantidade de pedidos sem `resolvedAt` e dentro do prazo, e o botão **Ver pedidos**.
- O botão envia um formulário em nova aba para `/api/flow/open` (protegida pelo Clerk, com a mesma checagem de papel), que pede o link (`panel-links`, com o id e o nome do usuário) e redireciona. Um `window.open` depois de uma chamada seria barrado pelo navegador.
- Falha ao falar com o Flow mostra uma mensagem e não afeta o resto do sistema.

## 9. Descrição para quem aprova

`POST /api/flow/describe` devolve linhas como **Paciente**, **Profissional**, **Quando** e, na remarcação, **Novo horário**, lidas do banco na hora. É a única saída de nome de paciente para o Flow, e o Flow não a grava.

## 10. Testes

- Vitest, puros: assinatura (válida, vencida, adulterada), conversão de data de parede, regras de horário e os textos da descrição.
- `*.db.test.ts`: isolamento entre clínicas em cada ferramenta, repetição do mesmo `actionId`, cada código de erro, clínica desligada e sem as variáveis.
- Antes de mexer na agenda: testes das conferências como estão hoje.
- Roteiro manual com o Flow local e o agente de teste.

## 11. Riscos aceitos

- Quem tem a `FLOW_CONNECTOR_KEY` pede link de painel de qualquer clínica ligada.
- O `reason` escrito pelo agente fica gravado no Flow e pode conter nome de paciente.
- Os agentes e as regras são criados pela API do Flow com a chave admin; não há tela para isso.
- O código da agenda em produção é tocado para compartilhar as conferências.
