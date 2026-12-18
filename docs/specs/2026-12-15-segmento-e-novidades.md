# Tipo de clínica (Odontologia ou Estética) e novidades

Data: 15/12/2026. Pedido do dono: a clínica escolhe o tipo no cadastro; a de estética não vê nada de dente e ganha as ferramentas dela. Junto entram novidades para os dois tipos. Outros sistemas servem só de referência do que faz falta: nenhum texto, desenho, nome de tela ou marca é copiado.

Fases F0 a F7, uma branch e um PR por fase. O plano de trabalho está em `docs/planos/2026-12-15-segmento-e-novidades.md`.

## O que já existe e fica

- Odontograma por faces (`tooth_findings`), planos de tratamento (`TreatmentPlan`, `TreatmentPlanItem`), orçamento com itens livres, evolução com dentes.
- Anexos com pastas, envio pelo celular por QR Code, documentos e assinatura com comprovação, questionários, linha do tempo do paciente.
- Retorno (`lib/recall.ts`) com periodicidade por procedimento, Financeiro completo, Carteira, Liberações, agendamento online, CRM, modelos oficiais do WhatsApp.
- `Patient.referredById` e a origem do paciente já existem.

## Decisões

1. **Uma coluna, um arquivo de regras.** `Tenant.segment` (`ODONTOLOGIA` ou `ESTETICA`, padrão `ODONTOLOGIA`). Toda diferença passa por `lib/segment.ts`: `hasFeature(segment, ...)` e `term(segment, ...)`. Nenhuma tela compara o tipo direto.
2. **Nenhuma clínica existente muda sozinha.** Todas ficam em Odontologia. Marcar uma como Estética é mudança de dado e espera o "pode" do dono.
3. **Trocar o tipo só esconde.** Marcações de dente, textos e procedimentos continuam no banco e voltam quando a clínica volta ao tipo antigo.
4. **Chave `TIPO_DE_CLINICA`.** Desligada, o cadastro não faz a pergunta e a clínica nasce em Odontologia, como hoje. A conta de cortesia já vê a troca em Configurações. Com `todos`, a pergunta aparece no cadastro. O tipo gravado vale sempre, com ou sem a chave.
5. **O registro do profissional ganha três campos** (`council`, `councilNumber`, `councilUf`). O campo antigo `registration` continua sendo o texto impresso e passa a ser montado com os três. Quem só tem o texto antigo segue igual até editar.
6. **Procedimento sem preço.** O catálogo inicial nasce com preço zero e a tela mostra "Definir preço". O valor só é cobrado depois que a clínica preencher.
7. **Catálogo, funil, robôs e modelos iniciais só nascem em clínica nova.** Trocar o tipo não cria nem apaga nada disso.
8. **LGPD.** A cópia dos dados do paciente (`lib/patient-lgpd.ts`) leva as marcações de dente quando elas existem, mesmo na Estética: o titular tem direito ao que está guardado.
9. **Dado de saúde.** Ficha de avaliação, mapa de aplicação e fotos clínicas exigem `prontuario`, e cada acesso vai para o histórico.

## Inventário do que é odontológico

"Some" quer dizer que não aparece na Estética. "Muda" quer dizer que o texto vem de `term()`. "Comum" fica igual nos dois tipos.

| Onde | O que tem | Na Estética |
|---|---|---|
| `pacientes/[id]/page.tsx`, `profile-full.tsx`, `record-tabs.tsx` | aba e bloco Odontograma | some |
| `pacientes/[id]/actions.ts` (`addToothFindings`, `updateToothFindings`, `deleteToothFinding`) | gravação por dente | recusada no servidor |
| `pacientes/[id]/profile-actions.ts` (`createPlanFromOdontogram`) e `profile-plans.tsx` | plano que nasce do odontograma | some e é recusado; fica o plano por itens |
| `evolutions-section.tsx` e gravação da evolução (`teeth`) | campo de dentes | some e é ignorado |
| `anamnesis-questions.ts` | "anestesia odontológica ou geral" | muda |
| `images-section.tsx` | "foto do sorriso" | muda |
| `orcamentos/_components/quote-builder.tsx`, `tooth-picker.tsx` | "Dente / região" e seletor de dentes | muda para "Região"; o seletor some |
| `orcamentos/actions.ts` (`planQuoteItems`), `orcamentos/novo/page.tsx` | itens do odontograma, "Dente 11" | some |
| `procedimentos/actions.ts` (`DEFAULT_CATEGORIES`) | categorias dos dois tipos misturadas | catálogo por tipo |
| `professional-modal.tsx`, `professional-actions.ts` | exemplos "Ortodontia" e "CRO-SP" | conselho e especialidades por tipo |
| `documents-panel.tsx`, `document-actions.ts` | CRO no exemplo, PDF de exemplo com dente e canal | muda |
| `lib/document-content.ts` (`contractTitle`), `financeiro/actions.ts`, `fin/receipt.ts` | CRO vira "serviços odontológicos" | muda: o tipo da clínica decide |
| `lib/doc-template.ts` | variável descrita como "CRO/CRM" | muda para "registro no conselho" |
| `agenda-config-panels.tsx` | exemplo "cadeira" | muda para "sala" ou "maca" |
| `payment-methods-panel.tsx` | exemplo "Convênio Odonto" | muda |
| `privacy-panel.tsx`, `lgpd-card.tsx` | odontograma na lista de dados | some do texto |
| `lib/patient-lgpd.ts` | marcações por dente na cópia | só aparece se houver registro |
| `lib/teeth.ts`, `lib/odontogram.ts`, `tooth-shapes.tsx` | regras e desenhos dos dentes | só usados no que some |
| `crm/defaults.ts` | funis e motivos de perda | comum |
| `crm/flow-templates.ts` | botões "Implante" e afins nos robôs prontos | opções por tipo |
| `crm/auto-tags-rules.ts` | dicionário de procedimentos | comum: já tem os dois e só marca o que a pessoa escreveu |
| `new-lead-modal.tsx`, `pipeline-menu.tsx`, `ad-topics.tsx`, `capture-rules.tsx`, `crm-settings.tsx`, `prefs-sections.tsx`, `crm/capture.ts` | exemplos com implante e aparelho | muda |
| `packages/whatsapp/src/templates.ts` | "muitos sorrisos" no aniversário | comum (sorriso serve aos dois) |
| `lib/clinic-templates.ts` | exemplo "Clínica Sorriso" | muda |
| `lib/products.ts` e site | "prontuário e odontograma" | texto que serve aos dois |
| `onboarding/_components/create-clinic-form.tsx` | "Ex: Clínica Odonto Silva" | muda conforme a escolha |
| Agenda, agendamento online, pacientes, financeiro, Retorno, campanhas, equipe, planos | nada de dente | comum |

## F1. Tipo de clínica

**Cadastro.** A primeira pergunta é "Que tipo de clínica é a sua?", com dois cartões: Odontologia ("consultório ou clínica odontológica") e Estética ("harmonização, estética facial e corporal, dermatologia estética"). Sem escolher, não continua, e o servidor confere. O site pode mandar `segmento=estetica` no link; a opção vem marcada e dá para trocar. Os Primeiros passos acompanham o tipo.

**Configurações › Clínica › Tipo de clínica.** Só o dono troca, depois de ler o que vai sumir e o que vai aparecer. A troca vai para o `AuditLog` com o tipo de antes e o de depois.

**Tela do outro tipo.** Abrir pelo endereço leva ao início com o aviso "Essa função é das clínicas de odontologia" ou "Essa função é das clínicas de estética". Gravação do outro tipo é recusada no servidor com a mesma frase.

**Conselhos.** Odontologia começa em CRO. Estética oferece CRM, CRO (harmonização orofacial), CRBM, COREN, CREFITO e Outro. Número e UF são obrigatórios quando há conselho.

**Só CRM.** Nas clínicas sem agenda, o tipo muda os robôs e os modelos de mensagem iniciais.

## F2. Estética 1 (chave `ESTETICA_FERRAMENTAS`)

- **Ficha de avaliação** (`aesthetic_assessments`): queixa, objetivo, fototipo de I a VI, biotipo de pele, Glogau, áreas de interesse e contraindicações, cada uma com observação. Cada avaliação nova guarda as anteriores. Contraindicação marcada vira alerta no topo da ficha e na janela do agendamento.
- **Produtos e lotes** (`aesthetic_products`, `product_lots`, `lot_usages`): tipo, unidade, rendimento da embalagem, validade depois de aberto (30 dias, ou o que a clínica definir), lote descartado. Avisos de lote vencendo em 30 dias, vencido com saldo e saldo baixo. Consulta "quem recebeu o lote". A entrada pode criar uma conta a pagar.
- **Mapa de aplicação** (`application_maps`, `application_points`): desenhos próprios de rosto (frente e perfil) e corpo (frente e costas). Cada ponto tem produto, lote, quantidade na unidade do produto, plano, técnica e nota. Concluir cria a evolução e baixa o lote na mesma transação. Lote vencido ou descartado não pode ser escolhido. Dá para comparar dois mapas e imprimir.

## F3. Estética 2

- **Pacotes de sessões** (`patient_packages`, `package_sessions`): o item do orçamento vira pacote quando ele é aprovado. Comparecer consome uma sessão; faltar só consome se a clínica ligar a regra. A sessão não gera cobrança nova.
- **Antes e depois** (`before_after_photos`, `image_consents`): fotos por ângulo, guia de enquadramento, comparação lado a lado ou com controle deslizante. O uso para divulgação tem consentimento próprio, assinado; sem ele, exportar fica bloqueado também no servidor.
- **Plano por itens**: procedimento, região, quantidade e ordem; vira orçamento em um clique.
- **Retornos por procedimento** (os dois tipos): "Revisão em X dias" e "Reaplicar em Y meses". Depois do comparecimento, o paciente entra no Retorno na data certa, com o motivo.

## F4. Prótese (chave `PROTESE`, só Odontologia)

Tabelas `prosthetic_orders` e `prosthetic_stages`. Quadro: A enviar, No laboratório, Prova no paciente, Voltou para a clínica, Instalação agendada, Instalado. A prova pode voltar ao laboratório quantas vezes precisar, e cada ida fica no histórico. Prazo vencido no laboratório deixa o cartão vermelho com os dias de atraso. O custo pode virar conta a pagar. Relatório por laboratório com XLSX.

## F5. Indicação (chave `INDICACAO`)

Tabelas `referrals` e `referral_rewards`, mais `Patient.referralToken`. O link `/indicacao/<token>` leva ao agendamento online (ou ao CRM) com quem indicou preenchido; abrir o link não grava nada. As etapas só andam para a frente, e "Recompensada" é sempre manual. Crédito usa a Carteira.

## F6. Comunicação

- **Reenvio da confirmação** (chave `REENVIO_CONFIRMACAO`): de 0 a 3 reenvios com intervalo próprio. Para quando o paciente responde, o horário muda ou a recepção muda a situação. Roda no `pg_cron` do Supabase, como o `crm-tick`, só com modelo aprovado, e a mesma mensagem nunca sai duas vezes.
- **Avaliação no Google** (chave `AVALIACAO_GOOGLE`): um link por unidade, envio automático depois do atendimento (desligado de fábrica) ou botão. No máximo um pedido por paciente a cada 6 meses, e nunca para quem pediu para não receber, cancelou ou faltou.

## F7. Financeiro

### Bloqueio por pendência (chave `BLOQUEIO_INADIMPLENCIA`, precisa do Financeiro completo)

Regras em `Tenant.settings.finance.debtBlock`, na tela Configurações › Financeiro › Regras, grupo "Pendências ao agendar". Nascem desligadas.

| Pendência | Conta quando |
|---|---|
| Conta vencida | a conta mais antiga venceu há mais de N dias |
| Saldo devedor | a soma em aberto, vencida ou a vencer, passa de R$ X |
| Documento | o documento mais novo de cada modelo escolhido não foi assinado; com a opção ligada, também quem tem orçamento aprovado e ainda não recebeu o documento |

Cada uma tem seu nível: não bloquear, avisar, pedir liberação ou bloquear. Com mais de uma pendência, vale o nível mais duro.

- **Recepção.** A regra vale ao criar o agendamento e ao trocar o paciente de um agendamento. Arrastar, remarcar e mudar a situação não passam por ela. O servidor confere de novo ao salvar.
- **Dono e administrador** são quem libera: "pedir liberação", para eles, vira a confirmação. "Bloquear" vale para todos.
- **Liberação.** Usa as Liberações do financeiro (tipo `BOOKING`). Vale 30 minutos, para um agendamento, de quem pediu, para aquele paciente. É gasta na mesma transação que cria o agendamento.
- **Quem não vê o financeiro** sabe só que há pendência, sem valor nem motivo.
- **Agendamento online.** "Pedir liberação" e "bloquear" param o pedido, porque não há quem libere na página pública. A frase é "Entre em contato com a clínica para agendar.", sem o motivo. "Avisar" deixa marcar.
- **Documento do prontuário** (atestado, receita, laudo, pedido de exame) não pode virar regra: a recepção saberia dele pelo aviso.
- **Selo** no topo da ficha e na janela do agendamento: em dia, com saldo devedor ou vencido há N dias. Some enquanto o financeiro antigo não foi copiado, para não dizer "em dia" por engano. Clicar mostra as contas e o "Enviar cobrança pelo WhatsApp", com o modelo da régua: o de atraso se venceu, o lembrete se ainda vai vencer. No máximo uma cobrança por conta por dia.

### Receita Saúde (chave `RECEITA_SAUDE`, precisa do Financeiro completo)

Tela Financeiro › Relatórios › Receita Saúde: escolhe o profissional e o mês, mostra o que entra, o que ficou de fora com o motivo, e baixa o arquivo.

**Formato conferido em 18/12/2026** no Manual do Receita Saúde, versão 2.1, pergunta 24, páginas 22 a 25, da Receita Federal: <https://www.gov.br/receitafederal/pt-br/centrais-de-conteudo/publicacoes/manuais/orientacao-tributaria/receita-saude-2.1.pdf>. A página do formato do arquivo do Carnê-Leão diz o mesmo: <https://www.gov.br/receitafederal/pt-br/assuntos/meu-imposto-de-renda/pagamento/carne-leao/manual/formato-arquivo>.

CSV com ponto e vírgula, até 1000 linhas, 16 campos por linha:

| # | Campo | O que o sistema põe |
|---|---|---|
| 1 | Data do pagamento | DD/MM/AAAA |
| 2 | Código do rendimento | `R01.001.001` |
| 3 | Ocupação | 225 médico, 226 dentista, 230 fonoaudiólogo, 231 fisioterapeuta, 232 terapeuta ocupacional, 255 psicólogo |
| 4 | Valor | vírgula no decimal, sem separador de milhar |
| 5 | Dedução | vazio |
| 6 | Descrição | até 255 caracteres, sem o procedimento feito |
| 7 | Recebido de | `PF` |
| 8 | CPF de quem pagou | responsável financeiro, ou o próprio paciente |
| 9 | CPF de quem foi atendido | paciente |
| 10 a 13 | CPF não informado, CNPJ, IRRF e valor do IRRF | vazios |
| 14 | Emite o recibo | `S` |
| 15 | CPF do profissional | o da conta usada no Carnê-Leão |
| 16 | Registro profissional | opcional, até 15 caracteres |

O manual não fala de cabeçalho (o exemplo não tem) nem de codificação. O arquivo sai sem cabeçalho e sem acento, que é igual em qualquer codificação. O teste `health-receipt.test.ts` compara a linha gerada com o exemplo do manual.

- **Entra:** recebimento já baixado, do profissional escolhido, com CPF válido de quem paga e de quem foi atendido. PIX e cartão do mesmo recebimento viram um recibo. Cada parcela paga é um recibo.
- **Fica de fora, com o motivo:** estornado, sem profissional, paciente sem CPF, responsável financeiro sem CPF, pago por convênio ou empresa, adiantamento guardado na carteira e conta paga com saldo da carteira.
- **Avisos:** clínica com CNPJ emite nota fiscal e não usa este caminho; mês já baixado (importar de novo repete os recibos); prazo da Receita encerrado, que é o último dia de fevereiro do ano seguinte (ADE Cofis nº 11/2025).
- **Dados:** `professionals.cpf` (cifrado), `healthOccupation` e `healthRegistry`. A tela mostra só os dois últimos números do CPF. Só quem vê os relatórios do financeiro baixa, e cada download fica na auditoria.

## Regras de dados

Toda tabela nova tem `tenantId`, índice por `tenantId` e RLS ligado sem política. O SQL de produção só acrescenta e fica em `docs/producao/`. O código lê sempre por `getTenantClient(tenantId)`. Conta em só leitura não grava nada.

## Planos

O tipo não muda o preço. Ferramentas de estética, prótese, indicação, reenvio e avaliação no Google entram em todos os planos com a Agenda. Bloqueio e Receita Saúde dependem do Financeiro completo. A tabela está em `lib/products.ts` (`FEATURE_NEEDS`).

## Fora deste pedido

Assistente de IA, cobrança por subconta, periograma e fichas de implante e ortodontia, assinatura da evolução, painel de metas, modo TV, check-in por QR, portal do paciente, NFS-e, DDA, estoque geral, radiologia, simulação de imagem e leitura das avaliações do Google.
