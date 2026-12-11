# Assistente da equipe: design

Data: 01/12/2026 · Status: desenho aprovado em conversa, aguardando revisão escrita · Continua a `2026-11-30-conector-flow-design.md`

## 1. Objetivo

A equipe pergunta dentro do DreamClin e recebe a resposta com dados reais da clínica. É a primeira frente do plano de IA e **só lê**.

**Pronto quando:** numa clínica de teste, proprietário e recepção perguntam pelo painel de conversa, cada um recebe só o que o cargo permite, e o gasto de cada resposta fica registrado.

## 2. Fora do escopo

Marcar, mover card, enviar mensagem, WhatsApp, relatório diário, prontuário, CPF e telefone.

## 3. Como funciona

- O painel de conversa chama o servidor do DreamClin, que chama o **cérebro** (serviço separado) com a pergunta, a chave do agente da clínica e quem perguntou.
- O cérebro age pelo Flow; o Flow chama este conector com `on_behalf_of`.
- O painel, o histórico e os limites vêm da `feat/ia`. O laço do modelo e as consultas dela **não** continuam no app.

## 4. Quem vê

- Liberado por `assistantEnabled` na assinatura ou no plano, como na `feat/ia`. O plano com IA, acima do Completo, é criado depois do piloto, com o preço.
- Clínica ligada ao Flow, variáveis `BRAIN_URL` e `BRAIN_KEY`, assinatura em dia.
- Limites: 30 perguntas por hora por pessoa e 100 por dia por clínica.

## 5. Ferramentas e permissão

O conector recebe `on_behalf_of.ref`, confere que é um usuário ativo **da clínica** e aplica `can(cargo, capacidade)` com o cargo do banco.

| Ferramenta | Capacidade | Situação |
| --- | --- | --- |
| `listar_profissionais`, `listar_procedimentos`, `agenda_do_dia`, `horarios_livres`, `agendamentos_do_paciente` | `agenda` | prontas |
| `buscar_paciente` | `pacientes` | pronta |
| `faturamento` (recebido no período, por forma) | `financeiro` | adaptar da `feat/ia` |
| `saldo_devedor` | `financeiro` | adaptar da `feat/ia` |
| `buscar_orcamentos` (por situação, paciente, parados há dias ou aprovados num período) | `financeiro` | nova |
| `listar_leads` (por etapa e sem resposta) | `crm`, com o módulo e a vaga no CRM | nova |

- As quatro novas **exigem** a pessoa: sem ela, `person_required`.
- Nas de agenda, a pessoa é conferida quando vem.
- Sem permissão: `forbidden`, e o assistente diz que o perfil não alcança.
- Os números batem com as telas: com o financeiro completo ligado, saem dos títulos e movimentos; sem ele, de pagamentos e orçamentos.
- Cada lista tem teto e avisa quando foi cortada. Nunca saem CPF, telefone, e-mail nem prontuário.

## 6. Ligar a clínica

`flow-enable.ts` passa a criar o agente `assistente-da-equipe` no Flow, com **só leituras** liberadas, e guardar a chave dele cifrada com a chave da clínica. A chave admin continua não sendo guardada.

## 7. Conversa e dados

- Histórico cifrado, apagado 30 dias depois da última mensagem, visível só para quem perguntou.
- Por resposta: modelo, tokens e nomes das ferramentas, para medir o custo por conversa e por clínica.
- Aviso na tela: é uma assistente virtual, pode errar e não dá orientação clínica.
- O que aparece nas respostas vai ao provedor do modelo, fora do Brasil. Antes de clínica real: revisão de LGPD e termo.

## 8. Falhas

Cérebro ou Flow fora do ar: o painel avisa e o resto do sistema segue. Nada do que não foi feito é mostrado como feito.

## 9. Testes

Cada ferramenta nova com isolamento entre clínicas e cada cargo; pessoa de outra clínica; números iguais aos da tela; limites; cérebro simulado fora do ar; conferência no navegador. As perguntas de `docs/perguntas-do-assistente.md` são a avaliação com modelo real.
