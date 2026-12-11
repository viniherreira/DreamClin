# Conectar a clínica pelo riaflo (lado do DreamClin)

Data: 11/12/2026

O riaflo já tem o botão "Conectar DreamClin" no painel dele. Falta o DreamClin responder: autenticar o proprietário, receber a autorização e dizer ao riaflo qual é a clínica. O contrato é o OAuth 2.0 com código de autorização e PKCE (S256); o DreamClin é o servidor de autorização. Nos textos o produto é **riaflo**; os identificadores continuam `flow`.

Sem `FLOW_URL`, `FLOW_CONNECTOR_KEY` e `FLOW_SIGNING_SECRET`, tudo daqui responde 404 e nada aparece na tela.

## Quem pode ligar

- Só o **proprietário**.
- Só clínica com o piloto de IA liberado (`assistantEnabled` na assinatura ou no plano). A decisão continua sendo nossa, clínica por clínica, até a revisão de LGPD: a IA processa fora do Brasil.

## Peças

| Peça | O que faz |
| --- | --- |
| `/riaflo/conectar` (página, exige login) | Confere `response_type=code`, `client_id=dreamclin`, `redirect_uri` igual a `FLOW_URL/painel/conexoes/retorno`, `code_challenge` e `S256`. Se algo não bate, mostra o erro e não redireciona. Mostra a clínica e o que o riaflo acessa. "Autorizar" ou "Cancelar" |
| Código | 32 bytes aleatórios, 5 minutos, um uso. No banco só o SHA-256, com clínica, pessoa, `code_challenge` e `redirect_uri` (`flow_auth_codes`) |
| `POST /api/flow/oauth/token` (pública) | `client_secret` é o `FLOW_SIGNING_SECRET`, comparado em tempo constante. O código é gasto antes das outras conferências. Confere de novo que a pessoa ainda é proprietária. Responde `external_ref` (id da clínica) e `name` |
| Manifesto | Ganha `connect` (URLs a partir de `NEXT_PUBLIC_APP_URL`) e os avisos `connection.created` e `connection.disabled` |
| Aviso `connection.created` | Grava a ligação. Conta diferente da anterior descarta a chave do assistente. Cria o agente do assistente (só consultas); se falhar, responde erro e o riaflo repete |
| Aviso `connection.disabled` | Desliga a ligação daquela conta e fecha os pedidos pendentes |
| "Desconectar do riaflo" em `/agentes` | Só o proprietário. Chama `POST /v1/connector/accounts/{id}/disconnect` e desliga aqui. Se o riaflo não responder, nada muda |
| `flow-enable.ts` | Continua para desenvolvimento. Ao religar, confere no riaflo se a conta ainda está ligada; se não estiver, pede outra |

O script e o aviso usam as mesmas funções (`packages/db/src/flow-link.ts`).

## Redirecionamento e CSP

A CSP do sistema tem `form-action 'self'`, e o Chrome aplica isso também ao redirecionamento depois de um formulário. Por isso:

- a decisão é uma server action que devolve o endereço, e a página navega até ele;
- `/api/flow/open` (abrir o painel) responde uma página com `meta refresh` em vez de `303`.

A CSP não muda.

## Abrir o painel em produção

O link que já entra logado (`panel-links`) só existe no riaflo em desenvolvimento. Quando ele é recusado, o botão leva a `FLOW_URL/painel/`, onde a pessoa entra com a conta dela.

## Dados

Tabela nova `flow_auth_codes`, só acréscimo: `docs/producao/2026-12-11-flow-conectar.sql`. Códigos vencidos da clínica são apagados quando um novo é criado.

## Limites aceitos

- `FLOW_URL` precisa ser o mesmo endereço que o navegador usa para abrir o riaflo (`FLOW_PUBLIC_URL` dele).
- Clínica só com o CRM pode ligar, mas não tem a tela `/agentes`: desconecta pelo painel do riaflo.
- Tirar a liberação do piloto não desliga uma clínica já ligada; para isso, desconectar ou `flow-enable.ts <slug> --off`.
