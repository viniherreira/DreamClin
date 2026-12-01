# Central de agentes: plano

**Spec:** `docs/specs/2026-12-01-central-de-agentes-design.md`.

**Arquitetura:** lógica em `apps/web/flow/`, tela em `app/(app)/agentes/`. Leitura em componentes de servidor, escrita em server actions. Trabalho na branch `feat/central-agentes`, a partir da `feat/flow-conector`.

## Restrições

- Sem tabela nova. A `connector_key` nunca vai ao navegador.
- Só `OWNER` e `ADMIN`, com `FLOW_*`, ligação ativa e módulo da agenda.
- Nomes lidos pelo cliente do tenant. Texto do agente é mostrado como texto.
- Limite de 5 segundos por chamada ao Flow.

## Arquivos

| Arquivo | Para quê |
| --- | --- |
| `flow/acesso.ts` | Quem pode usar a central (`centralAccess`) |
| `flow/central.ts` | Chamadas ao Flow: `listApprovals`, `listActions`, `listAgents`, `decide`, `setAgentStatus` |
| `flow/frases.ts` | Puro: frase de cada ação, estado, grupos de permissão, mensagens de erro |
| `flow/nomes.ts` | Resolve ids de paciente, profissional, procedimento e agendamento |
| `app/(app)/agentes/page.tsx`, `actions.ts`, `loading.tsx`, `_components/` | Tela |
| menu da gestão, `components/flow-banner.tsx` | Entrada |

## Tarefa 1: frases e permissões

- [ ] `flow/frases.test.ts` antes: cada ferramenta de ação, cada estado, remarcação só com o horário novo, id desconhecido, os três grupos de permissão, mensagens para `approval_not_pending`, `approval_expired`, `agent_disabled`.
- [ ] `flow/frases.ts`.

## Tarefa 2: acesso, cliente e nomes

- [ ] `flow/central.test.ts` (fetch simulado): cabeçalho com a chave, conta no caminho, `person` nas escritas, Flow fora do ar, erro com código.
- [ ] `flow/central.db.test.ts`: cada papel, ligação desligada, sem variáveis, nomes só da própria clínica.
- [ ] Implementar os três arquivos.

## Tarefa 3: tela

- [ ] Página com as abas por `?aba=`, cartões de pedido, atividade, agentes, confirmações e `AutoRefresh`.
- [ ] Item no menu só para quem tem acesso; a faixa leva a `/agentes`.
- [ ] `pnpm typecheck`, `pnpm lint`, testes.

## Tarefa 4: navegador

- [ ] Com o Flow local: aprovar, recusar, pausar, faixa sumindo; claro e escuro; largura de celular.
- [ ] Atualizar `docs/roteiro-flow-local.md`.
