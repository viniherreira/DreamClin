# Leituras do assistente da equipe: ajustes

Data: 04/12/2026 · Status: desenho aprovado em conversa · Continua a `2026-12-01-assistente-da-equipe-design.md`

## 1. Objetivo

O primeiro agente pronto do riaflo, o Tino, responde ao dono sobre dinheiro, orçamentos e leads usando as quatro consultas que já existem no conector (`faturamento`, `saldo_devedor`, `buscar_orcamentos`, `listar_leads`). Elas passam a entregar menos dado, a respeitar o plano da clínica e a contar certo.

Nenhuma ferramenta nova e nenhuma ação.

**Pronto quando:** numa clínica de teste, com o riaflo local, o Tino responde "quem está devendo?", "quais leads ninguém respondeu?" e "quais orçamentos estão parados?".

## 2. Fora do escopo

Central de agentes, painel de conversa, ferramentas de agenda (continuam entregando o nome completo do paciente), WhatsApp, rotinas sem pessoa perguntando e mudança no contrato do riaflo.

## 3. Dados mínimos

- Paciente: `pacienteId`, `pacienteNumero` (número da ficha, para distinguir nomes iguais) e primeiro nome.
- Lead: `id` e primeiro nome. Responsável: primeiro nome.
- Primeiro nome: a primeira palavra do cadastro. Título ("Dr.", "Dra.") leva a palavra seguinte. Palavra com 3 ou mais dígitos ou com `@` nunca sai: nome de contato do WhatsApp pode ser o próprio telefone ou um e-mail. Sem palavra aproveitável: "sem nome". "Contato do WhatsApp", o nome que o sistema dá a quem não tem, sai inteiro.
- Valores em centavos, inteiros, em campos terminados em `Centavos`. A descrição de cada ferramenta diz isso.
- CPF, telefone, e-mail, endereço e prontuário nunca saem.

## 4. Plano da clínica

| Ferramentas | Módulo exigido |
| --- | --- |
| `listar_leads` | CRM |
| Todas as outras, inclusive dinheiro e orçamentos | Agenda (gestão) |

Sem o módulo: `not_enabled`. Isso corrige a clínica só com CRM, hoje barrada também nos leads. A cortesia tem os dois.

O manifesto continua listando tudo. O riaflo busca um manifesto por conector, sem dizer a clínica, então esconder ferramenta por clínica exigiria mudar o contrato.

As conferências de pessoa e cargo continuam como estão.

## 5. Contas

- **Leads sem resposta:** a regra da tela de conversas, `awaitingReply` em conversa não recusada. Um lead sem conversa nenhuma não conta.
- **`chegouEm` e `desde`:** pelo dia no relógio da clínica.
- **Corte:** a lista tem teto de 50. `total` e `valorCentavos` contam tudo o que o filtro alcança, e `cortado` diz quando há mais.

## 6. Testes

Os `.db.test.ts` do conector: cada regra acima, isolamento entre clínicas, cada plano. Puro: a função do primeiro nome e o manifesto. Depois, o roteiro local com o riaflo, o cérebro e uma clínica fictícia.

## 7. Dados e LGPD

Primeiro nome, valores e datas vão ao provedor do modelo, fora do Brasil. Continua valendo: só clínica de teste.
