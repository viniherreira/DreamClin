# Testar o conector do riaflo na sua máquina

Lado do DreamClin. Subir o riaflo e cadastrar o conector está na documentação do repositório do riaflo (`docs/conector-local.md`).

**Só clínica de teste com dados fictícios.** O agente recebe nomes de pacientes; leia a seção de LGPD da spec (`docs/specs/2026-11-30-conector-flow-design.md`) antes de pensar numa clínica real.

## Antes de começar

- **Use um banco só para teste**, com o schema desta branch (`pnpm db:push`). Nunca o de produção.
- O riaflo fica em repositório próprio, privado (`main`).

## 1. O que você precisa

- O DreamClin rodando local na branch com o conector, com banco de desenvolvimento e Clerk de desenvolvimento, como no `README.md` da raiz.
- O riaflo rodando, com o painel.
- A `connector_key` e o `signing_secret` que o riaflo mostra ao cadastrar o conector.

No cadastro, o riaflo pede o `base_url` do DreamClin, que é o endereço do site visto **pelo riaflo**, mais `/api`:

| Onde roda o DreamClin | Onde roda o riaflo | `base_url` no riaflo | `FLOW_URL` no DreamClin |
| --- | --- | --- | --- |
| Na máquina | Em contêiner | `http://host.docker.internal:3000/api` | `http://localhost:8000` |
| Em contêiner na rede do riaflo | Em contêiner | `http://<contêiner do site>:3000/api` | `http://<contêiner do riaflo>:8000` |

## 2. Variáveis

Em `apps/web/.env.local`, as três juntas. Sem qualquer uma delas, as rotas respondem 404 e nada muda na tela.

```bash
FLOW_URL=http://localhost:8000
FLOW_CONNECTOR_KEY=<connector_key>
FLOW_SIGNING_SECRET=<signing_secret>
```

Reinicie o `pnpm dev` depois de mexer nelas.

## 3. Banco

```bash
pnpm db:push
pnpm --filter @clinicaiq/db exec tsx prisma/seed-plans.ts
```

Depois peça ao riaflo para sincronizar o manifesto (o DreamClin precisa estar no ar).

## 4. Clínica de teste

1. Crie a conta e a clínica pela tela, em `http://localhost:3000`, com dados inventados. O endereço curto (slug) aparece no link de agendamento online.
2. Cadastre uma profissional com expediente, um paciente fictício e um procedimento. O script abaixo faz os três ("Dra. Teste", segunda a sábado das 8h às 18h, "Joana Fictícia" e "Limpeza"). Ele precisa de `DATABASE_URL` e `ENCRYPTION_MASTER_KEY` e recusa banco que não seja local.

```bash
pnpm --filter @clinicaiq/db exec tsx prisma/flow-dados-teste.ts <slug>
```

3. Ligue a clínica ao riaflo. O script precisa de `FLOW_URL`, `FLOW_CONNECTOR_KEY` e `DATABASE_URL` no ambiente (ele não lê o `.env.local`):

```bash
pnpm --filter @clinicaiq/db exec tsx prisma/flow-enable.ts <slug>
```

A chave admin aparece **uma vez**. Guarde-a fora do repositório: é com ela que se criam agentes e regras.

## 5. Agente de teste

`apps/web/scripts/flow-agente.py` faz o trabalho de agenda só pelo MCP do riaflo: lista profissionais e procedimentos, vê a agenda do dia, procura o paciente, vê horários, marca, tenta repetir, tenta o mesmo horário, remarca, confirma e pede o cancelamento, que fica esperando aprovação.

Roda em qualquer Python 3.12 com o SDK `mcp` 2, `httpx` e `httpx2` (o ambiente de desenvolvimento do riaflo já tem).

| Variável | Para quê |
| --- | --- |
| `FLOW_ADMIN_KEY` | Chave admin da clínica (obrigatória) |
| `FLOW_URL` | Endereço do riaflo; padrão `http://localhost:8000` |
| `PACIENTE` | Nome a procurar; padrão `Joana` |
| `ESPERAR` | Segundos esperando a decisão antes de sair; padrão 0 |

```bash
FLOW_ADMIN_KEY=<chave admin> python apps/web/scripts/flow-agente.py
```

Com o riaflo em contêiner, a partir da pasta do repositório do riaflo (troque o caminho do DreamClin se precisar):

```bash
docker compose cp ../clinicaIQ/apps/web/scripts/flow-agente.py dev:/tmp/flow-agente.py
docker compose exec -e FLOW_ADMIN_KEY=<chave admin> dev python /tmp/flow-agente.py
```

Cada execução cria um agente novo e deixa um agendamento esperando a decisão sobre o cancelamento.

## 6. O que conferir

1. Entre no DreamClin como proprietário ou administrador. No topo da gestão aparece "1 pedido esperando sua decisão" (recarregue a página se ela já estava aberta), e o menu tem **Agentes**.
2. **Ver pedidos** abre a central em `/agentes`.
3. Em **Pedidos**, aprove ou recuse; o pedido some e a agenda reflete a decisão.
4. Em **Atividade**, cada ação aparece em uma frase, com o resultado.
5. Em **Agentes**, pause um agente e reative.
6. **Ajustar regras e criar agentes no riaflo** abre o painel em outra aba. Use um navegador comum: um navegador embutido que não abre abas transforma o envio em GET e mostra o erro 405.
7. Entre como recepção ou profissional: não há faixa nem menu, e `/agentes` não existe.
8. Pare o riaflo: a central avisa que não conseguiu falar com ele e o resto do sistema segue.

A central precisa de um riaflo com as rotas `/v1/connector/accounts/{id}/approvals`, `/actions` e `/agents`.

Se a faixa não aparecer, confira se o aviso chegou:

```sql
select "approvalId", "expiresAt", "resolvedAt" from flow_approvals;
```

## 7. Assistente da equipe

Precisa também do cérebro (repositório próprio) no ar e do riaflo aceitando o endereço por onde o cérebro o chama (`FLOW_MCP_ALLOWED_HOSTS`).

1. No `.env.local`, `BRAIN_URL` e `BRAIN_KEY` (a mesma chave com que o cérebro foi subido).
2. Libere a clínica: `UPDATE subscriptions SET "assistantEnabled" = true WHERE "tenantId" = '<id>';`
3. Rode `flow-enable.ts <slug>` de novo (com `ENCRYPTION_MASTER_KEY` no ambiente): ele cria o agente `assistente-da-equipe`, só com consultas, e guarda a chave cifrada.
4. Entre no DreamClin: o botão **Assistente** aparece embaixo, à direita.

Sem crédito de API, o cérebro pode subir com um modelo simulado: ele só repete o que a ferramenta devolveu, mas prova a ligação e as permissões. As perguntas para avaliar o modelo de verdade estão em `docs/perguntas-do-assistente.md`.

Para produção, rodar, nesta ordem, `docs/producao/2026-11-30-flow.sql`, `2026-12-01-assistente.sql` e `2026-12-11-flow-conectar.sql`.

## 8. Tino: as perguntas do dono

O assistente da equipe pronto do riaflo, o Tino, usando as consultas deste conector. Troque os passos 4 e 5 por estes.

1. Clínica fictícia com respostas conhecidas (só aceita banco local). O comando imprime os ids do dono e da recepção:

```bash
pnpm --filter @clinicaiq/db exec tsx prisma/assistente-avaliacao.ts
```

2. Com o DreamClin no ar, sincronize o conector no riaflo e ligue a clínica. Sem `ENCRYPTION_MASTER_KEY` no ambiente, o script não cria o agente próprio do DreamClin, e fica só o Tino:

```bash
env -u ENCRYPTION_MASTER_KEY pnpm --filter @clinicaiq/db exec tsx prisma/flow-enable.ts clinica-avaliacao
```

3. No painel do riaflo (`docker compose exec dev python -m flow.cli admin panel-link <account_id> --name "Dono"`), em **Agentes**, use o Tino com **Usar este agente**. Se o cartão não aparecer, o build do painel está antigo: `docker compose run --rm web npm run build`. O Tino recebe as dez consultas e nenhuma ação. Guarde a chave.
4. Suba o cérebro (seção "Rodar" do repositório dele), com `FLOW_URL` apontando para o riaflo, e pergunte em `POST /v1/answer` com o perfil `assistente-da-equipe`, a chave do Tino e o id do dono em `person.ref`.

Respostas esperadas na clínica fictícia:

| Pergunta | Consulta | O que deve sair |
| --- | --- | --- |
| Quem está devendo? | `saldo_devedor` | Maria, 35000 centavos |
| Quais leads ninguém respondeu? | `listar_leads` com `semResposta` | Rita |
| Quais orçamentos estão parados? | `buscar_orcamentos` com `paradosHaDias: 7` | João, orçamento 2, 120000 centavos |

O modelo simulado escolhe a consulta por palavra-chave e não pede filtros: serve para provar a ligação, não a resposta. Para a resposta de verdade, o cérebro precisa de um modelo real, que gasta crédito.

Em 04/12/2026 o Haiku 5.5 respondeu certo às três perguntas, convertendo os centavos em reais. Rodado pelo Claude de linha de comando ligado ao riaflo, com o texto fixo do perfil, e não pelo cérebro; uma execução por pergunta. No mesmo dia, as 20 perguntas repetidas do mesmo jeito deram 20 certas ([resultado](avaliacao-assistente-resultado.md)).

Um contêiner novo do cérebro, em 04/12/2026, respondeu 500 com `opentelemetry-api` 1.46.0 e `fastapi` 0.165.1. Com `fastapi==0.165.0` e `opentelemetry-api==1.45.3` funcionou.

## 9. Conectar pelo painel do riaflo

É o caminho do dono da clínica, sem script (spec `docs/specs/2026-12-11-conectar-pelo-riaflo-design.md`).

1. `FLOW_URL` precisa ser o endereço que o navegador usa para abrir o riaflo (o `FLOW_PUBLIC_URL` dele), e `NEXT_PUBLIC_APP_URL`, o do DreamClin. Em endereço local, o riaflo precisa de `FLOW_WEBHOOK_ALLOW_PRIVATE=1`, e o `token_url` tem de ser alcançável pelo servidor dele.
2. Libere a clínica de teste: `UPDATE subscriptions SET "assistantEnabled" = true WHERE "tenantId" = '<id>';`
3. Sincronize o conector no riaflo (o manifesto ganhou `connect` e os avisos de conexão).
4. No painel do riaflo, em **Conexões**, clique em **Conectar DreamClin**, entre como proprietário e autorize.
5. Para desfazer: **Desconectar do riaflo** em `/agentes`, ou **Desconectar** no painel.

## 10. Desligar

```bash
pnpm --filter @clinicaiq/db exec tsx prisma/flow-enable.ts <slug> --off
```

Rodar de novo sem `--off` religa a mesma conta; se ela foi desconectada no riaflo, o script pede outra. Para desligar tudo, apague as três variáveis.

## Testes automáticos

Os de banco precisam de um Postgres só de teste, com o schema aplicado e os planos cadastrados:

```bash
pnpm --filter @clinicaiq/web test
pnpm typecheck
```
