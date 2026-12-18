# DreamClin: roteiro

Atualizado em 14/12/2026. O produto se chama DreamClin; "ClinicaIQ" sobrou só nos
nomes de pacotes e do repositório.

## No ar

**Clínica**
- [x] Pacientes: cadastro, prontuário, anamnese, odontograma por faces, arquivos, documentos com assinatura, questionário por link
- [x] Agenda: dia, semana e mês, repetição, escalas, bloqueios, unidades, lista de espera, agendamento online
- [x] Orçamentos: PDF, contrato, recibo e link público para o paciente responder
- [x] Financeiro completo: caixa, contas, carteira, conciliação, comissões, régua de cobrança, relatórios
- [x] Equipe, perfis de acesso e auditoria
- [x] Lembretes e confirmações pela API oficial do WhatsApp

**CRM**
- [x] Funil, leads, tags, tarefas, conversas, transmissões, robô e automações por etapa
- [x] Cargos, rodízio e distribuição de conversas
- [x] Anúncios da Meta e do Google, com origem do lead

**Conta**
- [x] Planos Agenda, CRM e Completo, pagos por 3, 6 ou 12 meses, com teste grátis do plano escolhido
- [x] Tech Provider e App Review da Meta aprovados (10/11 e 06/12/2026)

## Pronto, esperando liberar

Aparece só na conta de cortesia do dono até a chave ser ligada na Vercel.

- [x] Orçamento, aniversário e campanhas pelo WhatsApp oficial (`WHATSAPP_MODELOS=todos`, ligado em 15/12/2026; cada texto depende da aprovação da Meta)
- [x] Orçamento por link na tela (`ORCAMENTO_LINK=todos`, ligado em 15/12/2026)
- [x] Tipo de clínica no cadastro, Odontologia ou Estética (`TIPO_DE_CLINICA=todos`, ligado em 18/12/2026)
- [x] Ferramentas da Estética: ficha de avaliação, produtos e lotes, mapa de aplicação, pacotes de sessões, antes e depois (`ESTETICA_FERRAMENTAS=todos`, ligado em 18/12/2026)
- [x] Prótese com o laboratório, só na odontologia: quadro por etapa, prazo, instalação pela agenda e relatório (`PROTESE=todos`, ligado em 18/12/2026)
- [x] Indicação, nos dois tipos: link de cada paciente, quadro por etapa, recompensa com crédito na carteira e relatório (`INDICACAO=todos`, ligado em 18/12/2026)
- [x] Reenvio da confirmação a quem não respondeu, até três vezes (`REENVIO_CONFIRMACAO=todos`, ligado em 18/12/2026)
- [x] Convite para avaliar no Google, sozinho ou pelo botão na agenda (`AVALIACAO_GOOGLE=todos`, ligado em 18/12/2026; o texto depende da aprovação da Meta)
- [x] Bloqueio por pendência ao agendar, em quatro níveis, e selo financeiro do paciente com cobrança pelo WhatsApp (`BLOQUEIO_INADIMPLENCIA=todos`, ligado em 18/12/2026)
- [x] Arquivo do Receita Saúde para o Carnê-Leão de quem atende como pessoa física (`RECEITA_SAUDE=todos`, ligado em 18/12/2026)
- [x] Retornos por procedimento nos dois tipos de clínica, com aviso pelo WhatsApp (`ESTETICA_FERRAMENTAS=todos`, ligado em 18/12/2026)
- [ ] Contador das mensagens grátis do mês em Canais (`WHATSAPP_USO=todos`)

## Depende do dono

- [ ] Forma de pagamento na conta do WhatsApp na Meta (sem ela os lembretes não saem)
- [ ] Resposta do Google sobre a verificação do aplicativo
- [ ] Cópia de segurança diária: criar o depósito e os segredos (`docs/COPIA-DE-SEGURANCA.md`)
- [ ] Teste de uma cobrança real por PIX
- [ ] Aviso de fim do teste grátis por e-mail (precisa de uma conta num serviço de envio)
- [ ] Nome e e-mail do responsável pelos dados (LGPD)

## Arrumação interna

- [x] Configurações dividida por assunto (clínica, profissionais, equipe, privacidade, mensagens, documentos)
- [ ] Dividir os outros arquivos grandes quando forem mexidos: `agenda/actions.ts` e `orcamentos/actions.ts`

## Ideias para depois

- Pesquisa de satisfação (NPS)
- Integração com convênios
