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

## Tarefas do dono

- [x] Liberar as quatro chaves que já estavam prontas (feito em 15/12/2026).
- [ ] Cadastrar a forma de pagamento na Meta. Em 30 dias, 145 de 167 lembretes falharam.
- [ ] Decidir sobre a verificação em duas etapas, que depende do plano pago do Clerk.
- [ ] Dizer quais clínicas existentes são de Estética. A lista vai pelo chat, porque o repositório é público.
- [ ] Juntar a branch `chore/dividir-configuracoes` antes do PR da F1.
