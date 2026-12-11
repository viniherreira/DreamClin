# Leituras do assistente da equipe: plano

**Goal:** As quatro consultas de dinheiro, orçamentos e leads do conector entregam menos dado, respeitam o plano da clínica e contam certo.

**Architecture:** Só muda `apps/web/flow/`. A trava do plano fica em `execute.ts`, antes da conferência da pessoa. As contas continuam em `leituras.ts`.

**Tech Stack:** Next.js, Prisma, Vitest, PostgreSQL.

**Spec:** `docs/specs/2026-12-04-leituras-do-tino-design.md`

## Global Constraints

- Só leitura (`kind: "read"`). Nenhuma ferramenta nova, nenhuma ação.
- Nunca saem CPF, telefone, e-mail, endereço nem prontuário. Paciente: `pacienteId`, `pacienteNumero` e primeiro nome.
- Valores em centavos, inteiros, em campos terminados em `Centavos`.
- Teto de 50 linhas; `total` e somas contam tudo; `cortado` avisa.
- Todo acesso pelo cliente do tenant.
- Nome do produto nos textos: "riaflo". Identificadores continuam `flow`.
- Não alterar a central de agentes.
- Testes de banco só em banco de teste, com dados fictícios.

---

### Task 1: Primeiro nome

**Files:** Create `apps/web/flow/primeiro-nome.ts`, `apps/web/flow/primeiro-nome.test.ts`

**Interfaces:** Produces `primeiroNome(nome: string): string`.

- [ ] Teste que falha:

```ts
import { describe, expect, it } from 'vitest';
import { primeiroNome } from './primeiro-nome';

describe('primeiro nome', () => {
  it.each([
    ['Maria Souza', 'Maria'],
    ['  João   de Lima ', 'João'],
    ['Dra. Ana Lima', 'Dra. Ana'],
    ['Dr Pedro Sá', 'Dr Pedro'],
    ['Contato do WhatsApp', 'Contato do WhatsApp'],
  ])('%s vira %s', (nome, esperado) => expect(primeiroNome(nome)).toBe(esperado));

  // Nome de contato do WhatsApp é o que a pessoa quiser: telefone, e-mail, emoji.
  it.each(['11987654321', '(11) 98765-4321', '+55 11 98765-4321', 'joana@exemplo.com', 'Joana11987654321', '✨', 'Dra.', ''])(
    '"%s" não sai',
    (nome) => expect(primeiroNome(nome)).toBe('sem nome'),
  );
});
```

- [ ] `pnpm exec vitest run flow/primeiro-nome` falha (módulo não existe).
- [ ] Implementação:

```ts
/**
 * O que sai de um nome para o agente, e dele para o provedor do modelo. Nome de
 * lead vem do WhatsApp e pode ser o telefone ou um e-mail: esses não saem.
 */
const TITULO = /^(dr|dra|sr|sra|prof|profa)\.?$/i;
/** O nome que o sistema dá a quem não tem. */
const SEM_CADASTRO = 'Contato do WhatsApp';

export function primeiroNome(nome: string): string {
  const limpo = nome.trim();
  if (limpo === SEM_CADASTRO) return limpo;
  const [primeira = '', segunda = ''] = limpo.split(/\s+/);
  const titulo = TITULO.test(primeira);
  const palavra = titulo ? segunda : primeira;
  if (!/\p{L}/u.test(palavra) || /@|(\d\D*){3}/.test(palavra)) return 'sem nome';
  return titulo ? `${primeira} ${palavra}` : palavra;
}
```

- [ ] Teste passa. Commit: `feat(flow): primeiro nome sem telefone nem e-mail`.

### Task 2: Plano da clínica

**Files:** Modify `apps/web/flow/execute.ts`; test `apps/web/flow/leituras.db.test.ts`

**Interfaces:** `execute` inalterado; `listar_leads` exige `modules.crm`, o resto exige `modules.clinic`.

- [ ] Teste que falha, no `describe` de `leituras.db.test.ts`:

```ts
  it('cada leitura segue o módulo do plano: leads é do CRM, o resto é da agenda', async () => {
    const periodo = { inicio: '2026-12-01', fim: '2026-12-31' };
    const soCrm = await clinica('socrm', { clinicEnabled: false, crmEnabled: true });
    await prisma.user.update({ where: { id: soCrm.dono }, data: { crmSeat: true } });
    expect(codigo(await run(soCrm.id, 'listar_leads', {}, soCrm.dono))).toBe('ok');
    for (const tool of ['faturamento', 'saldo_devedor', 'buscar_orcamentos', 'agenda_do_dia']) {
      expect(codigo(await run(soCrm.id, tool, { ...periodo, data: '2026-12-01' }, soCrm.dono))).toBe('not_enabled');
    }
    const soAgenda = await clinica('soagenda');
    expect(codigo(await run(soAgenda.id, 'listar_leads', {}, soAgenda.dono))).toBe('not_enabled');
    expect(codigo(await run(soAgenda.id, 'saldo_devedor', {}, soAgenda.dono))).toBe('ok');
  });
```

- [ ] Falha: leads da clínica só CRM devolve `not_enabled`; os da só agenda, `forbidden`.
- [ ] Em `execute.ts`, trocar a checagem única de `clinic` por:

```ts
  // `hasOwn`: "constructor" e afins não são ferramentas.
  const conhecida = Object.hasOwn(READS, tool) || Object.hasOwn(CONSULTAS, tool) || Object.hasOwn(ACTIONS, tool);
  if (!conhecida) return fail('not_found', 'ferramenta desconhecida');
  // Sem o módulo, a tela não mostra: o agente também não vê. Leads são do CRM; o resto, da agenda.
  const modules = await getTenantModules(tenantId);
  if (tool === 'listar_leads' ? !modules.crm : !modules.clinic) {
    return fail('not_enabled', 'isso não faz parte do plano da clínica');
  }
```

- [ ] `pnpm exec vitest run flow` passa. Commit: `fix(flow): cada consulta segue o modulo do plano`.

### Task 3: Dados mínimos, centavos e contas

**Files:** Modify `apps/web/flow/leituras.ts`, `apps/web/flow/manifest.ts`, `apps/web/flow/manifest.test.ts`, `apps/web/flow/leituras.db.test.ts`, `packages/db/prisma/assistente-avaliacao.ts`

**Interfaces:** Consumes `primeiroNome`. Produces os formatos:

- `faturamento`: `{ inicio, fim, totalCentavos, recebimentos, porForma: [{ forma, totalCentavos }] }`
- `saldo_devedor`: `{ totalEmAbertoCentavos, totalVencidoCentavos?, itens: [{ pacienteId, pacienteNumero, paciente, emAbertoCentavos, vencidoCentavos? }], total, cortado }`
- `buscar_orcamentos`: `{ valorCentavos, itens: [{ numero, pacienteId, pacienteNumero, paciente, situacao, totalCentavos, enviadoEm, aprovadoEm }], total, cortado }`
- `listar_leads`: `{ itens: [{ id, nome, etapa, responsavel, chegouEm, semResposta }], total, cortado }`

- [ ] Ajustar os testes existentes para os formatos novos, com paciente de nome e sobrenome, e acrescentar: corte acima de 50 com `total` e `valorCentavos` completos; lead com conversa recusada ou sem `awaitingReply` não conta como sem resposta; nome de lead que é telefone sai "sem nome"; `chegouEm` e `desde` pelo dia da clínica.
- [ ] Manifesto: teste de que as quatro são `read`, que as de dinheiro dizem "centavos" na descrição e que a versão mudou.
- [ ] Ver os testes falharem.
- [ ] Implementar em `leituras.ts`: sem `reais`; `primeiroNome` em paciente, lead e responsável; orçamentos com `count` e `aggregate` sobre o mesmo `where` e `take: TETO`; leads com o filtro `awaitingReply` no `where`, `count` e `take: TETO`; `clinicDayOf` em `chegouEm`.
- [ ] No script de avaliação, a conversa nasce com `awaitingReply: ultima === 'INBOUND'`.
- [ ] `pnpm exec vitest run flow` e `pnpm typecheck` passam. Commit: `feat(flow): consultas com dados minimos, centavos e contas completas`.

### Task 4: Roteiro com o riaflo local

**Files:** Modify `docs/roteiro-flow-local.md`

- [ ] Rodar o roteiro: riaflo com `docker compose up -d --wait dev`, DreamClin local, `assistente-avaliacao.ts`, `flow-enable.ts`, agente Tino pelo modelo do painel, cérebro, e as três perguntas.
- [ ] Escrever no roteiro os passos que funcionaram. Commit: `docs(flow): roteiro das perguntas do assistente com o riaflo`.
