# Central de agentes: design

Data: 01/12/2026 · Status: desenho aprovado em conversa, aguardando revisão escrita · Continua a `2026-11-30-conector-flow-design.md`

## 1. Objetivo

Dar ao dono da clínica um lugar no DreamClin para ver e controlar o que os agentes fazem. Hoje há só uma faixa e um salto para o painel do Flow em outra aba.

**Pronto quando:** numa clínica de teste, o proprietário aprova e recusa pedidos, lê o que o agente fez e pausa um agente sem sair do DreamClin.

## 2. Fora do escopo

Conversar com o agente dentro do DreamClin, criar agente, trocar chave, mudar regras (continuam no painel do Flow) e juntar com o assistente da `feat/ia`.

## 3. Quem vê

Item **Agentes** no menu da gestão e a página `/agentes`: só `OWNER` e `ADMIN`, com as variáveis `FLOW_*`, ligação ativa e módulo da agenda. Fora disso, o item não aparece e a página responde como inexistente.

## 4. Tela

Cabeçalho com o estado da ligação e três abas.

**Pedidos** (padrão)
- Um cartão por pedido: o que o agente quer fazer, paciente, profissional, quando, motivo do agente, prazo.
- **Aprovar** e **Recusar** pedem confirmação, com recado opcional ao agente.
- Pedido já decidido ou vencido mostra o que aconteceu e atualiza a lista.
- Vazio: diz que não há nada esperando.

**Atividade**
- Só ações (consultas ficam de fora), da mais nova para a mais antiga, 50 por vez, com "ver mais".
- Uma frase por linha: hora, o que fez, paciente e horário, e o resultado: feito, esperando, recusado pela pessoa, não deu (com o motivo em linguagem comum) ou bloqueado pelas regras.
- Remarcação mostra só o horário **novo**: o Flow não guarda o anterior.

**Agentes**
- Um cartão por agente: nome, se está ativo, e o que pode fazer em três grupos: faz sozinho, pede aprovação, não pode.
- **Pausar** e **Reativar**, com confirmação. Pausado, a chave dele para de funcionar.
- Botão **Ajustar regras no Flow**, que usa `/api/flow/open` (nova aba).

A faixa amarela continua, e o botão dela passa a abrir `/agentes` na mesma aba.

## 5. Dados

- O navegador fala só com o DreamClin. O servidor chama o Flow com a `connector_key` e a conta da clínica (`flow_connections.accountId`). A chave nunca vai ao navegador.
- Leitura em componentes de servidor; decidir e pausar em server actions. Cada action confere de novo o cargo, a ligação e a clínica, e envia `person` com o id e o nome de quem clicou.
- O Flow devolve só identificadores. Os nomes de paciente, profissional e procedimento são lidos **no DreamClin**, pelo cliente do tenant, em uma consulta por tipo. Id que não é da clínica aparece como "não encontrado".
- Depois de decidir, o pedido é marcado em `flow_approvals` na hora, para a faixa não esperar o aviso do Flow.
- A página se atualiza sozinha com `components/auto-refresh.tsx`.
- Nenhuma tabela nova.

## 6. Falhas

- Flow fora do ar ou lento (limite de 5 segundos): a página diz que não conseguiu falar com o Flow e oferece tentar de novo. O resto do sistema não é afetado.
- Falha ao decidir: nada muda na tela, e a mensagem diz se vale tentar de novo. Se a resposta se perder, a lista recarregada mostra o estado real.

## 7. Visual e acessibilidade

Componentes e tema atuais (`components/ui`, teal e marinho), claro e escuro, do celular ao desktop. Estado nunca só por cor. Abas e confirmações usáveis por teclado, com o resultado anunciado ao leitor de tela.

## 8. Testes

- Vitest: frases da atividade e dos grupos de permissão; resolução de nomes com isolamento entre clínicas; cada papel; ligação desligada; Flow fora do ar; erros de decisão.
- Navegador, com o Flow local: aprovar, recusar, pausar e a faixa sumindo, nos temas claro e escuro e em largura de celular.

## 9. Dependências e riscos

- Depende das rotas novas do Flow para o conector.
- A atividade e os pedidos mostram nomes de pacientes na tela do dono. Eles já são dele; nada novo sai para fora.
- O `reason` do agente aparece como ele escreveu e pode conter qualquer coisa: é mostrado como texto, nunca como marcação.
- Fica melhor num PR separado do conector, para o viniherreira revisar o conector primeiro.
