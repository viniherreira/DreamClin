# Conector do Flow: plano de implementação

**Spec:** `docs/specs/2026-11-30-conector-flow-design.md` (ler junto).

**Objetivo:** o DreamClin como conector do Flow: ferramentas da agenda, aviso de pedido e botão do painel, desligado por padrão.

**Arquitetura:** regras puras em `apps/web/flow/` (assinatura, datas, manifesto); acesso ao banco em `apps/web/flow/tools.ts`, sempre com o `tenantId` da ligação; quatro rotas em `app/api/flow/`. As conferências da agenda vão para `lib/agenda-booking.ts`, usadas pela tela e pelo conector.

**Depende de:** o plano `descrever-e-resolver` do Flow, para o roteiro final.

## Restrições

- Branch `feat/flow-conector`. Sem push, sem PR sem pedido. Commits em português, sem assinatura de assistente.
- Sem `FLOW_URL`, `FLOW_CONNECTOR_KEY` e `FLOW_SIGNING_SECRET`, as rotas respondem 404 e nada muda na tela.
- Datas de parede: "14:00" é 14:00Z (`Date.UTC`).
- Nada de telefone, CPF, e-mail ou prontuário para fora. `summary` sem nome.
- Nunca rodar teste nem `db push` contra o banco de produção.

## Tarefa 0: ambiente (não vai para o repositório)

Esta máquina não tem pnpm, `node_modules`, `.env` nem Postgres local. Os testes rodam em contêineres, com um compose **fora do repositório** (pasta temporária), para não mudar o ambiente do time.

- [ ] Serviços: `postgres:16` (banco `clinicaiq_dev`) e `node:24` com o repositório montado em `/app`, volumes para `node_modules` e para a loja do pnpm.
- [ ] No contêiner: `corepack enable && pnpm install --frozen-lockfile && pnpm db:generate && pnpm db:push` com `DATABASE_URL` e `DIRECT_URL` apontando para o contêiner.
- [ ] `ENCRYPTION_MASTER_KEY` de teste, só no ambiente do contêiner.
- [ ] Linha de base: `pnpm --filter @clinicaiq/web test` e `pnpm typecheck`. **Anotar o que já falha antes de mexer.** Se a instalação não funcionar, parar e avisar.

Comandos abaixo: `T` = `pnpm --filter @clinicaiq/web exec vitest run`.

## Tarefa 1: conferências da agenda num arquivo comum

Arquivos: criar `apps/web/lib/agenda-booking.ts` e `agenda-booking.db.test.ts`; alterar `app/(app)/agenda/actions.ts`.

- [ ] Teste que falha (banco): cria clínica, profissional, paciente, um agendamento 09:00–09:30 e um bloqueio 11:00–12:00 em `2099-01-05`; espera `findConflict` achar o de 09:15, não achar 09:30, ignorar o próprio id e os `CANCELLED`/`MISSED`; `findBlocked` achar 11:30; nada de outra clínica.
- [ ] Implementar movendo o código **sem mudar o comportamento**:

```ts
import { prisma, type Prisma } from '@clinicaiq/db';

type Db = Prisma.TransactionClient | typeof prisma;

/** Outro agendamento do profissional no intervalo. Vale em todas as unidades. */
export function findConflict(
  db: Db, tenantId: string, professionalId: string, start: Date, end: Date, excludeId?: string,
) {
  return db.appointment.findFirst({
    where: {
      tenantId,
      professionalId,
      status: { notIn: ['CANCELLED', 'MISSED'] },
      NOT: excludeId ? { id: excludeId } : undefined,
      AND: [{ startTime: { lt: end } }, { endTime: { gt: start } }],
    },
    include: { patient: { select: { name: true } }, unit: { select: { name: true } } },
  });
}

export function findBlocked(db: Db, tenantId: string, professionalId: string, start: Date, end: Date) {
  return db.blockedSlot.findFirst({
    where: { tenantId, professionalId, AND: [{ startTime: { lt: end } }, { endTime: { gt: start } }] },
  });
}
```

Em `actions.ts`, apagar `checkConflict` e `checkBlocked` e chamar `findConflict(prisma, …)` e `findBlocked(prisma, …)` nos três lugares.
- [ ] `T lib/agenda-booking.db.test.ts`, suíte inteira e `pnpm typecheck` iguais à linha de base.
- [ ] Commit: `refactor(agenda): conferencias de horario num arquivo comum`

## Tarefa 2: tabelas

Arquivos: `packages/db/prisma/schema.prisma`, `docs/producao/2026-11-30-flow.sql`.

- [ ] Modelos (e `flowConnection FlowConnection?`, `flowExecutions FlowExecution[]`, `flowApprovals FlowApproval[]` em `Tenant`):

```prisma
model FlowConnection {
  id         String    @id @default(cuid())
  tenantId   String    @unique
  accountId  String    @unique
  disabledAt DateTime?
  createdAt  DateTime  @default(now())
  tenant     Tenant    @relation(fields: [tenantId], references: [id])

  @@map("flow_connections")
}

model FlowExecution {
  id        String   @id @default(cuid())
  tenantId  String
  actionId  String   @unique
  response  Json?
  createdAt DateTime @default(now())
  tenant    Tenant   @relation(fields: [tenantId], references: [id])

  @@index([tenantId, createdAt])
  @@map("flow_executions")
}

model FlowApproval {
  id         String    @id @default(cuid())
  tenantId   String
  approvalId String    @unique
  expiresAt  DateTime
  resolvedAt DateTime?
  tenant     Tenant    @relation(fields: [tenantId], references: [id])

  @@index([tenantId, resolvedAt, expiresAt])
  @@map("flow_approvals")
}
```

- [ ] SQL em `docs/producao/`, no padrão dos outros: `CREATE TABLE IF NOT EXISTS`, chaves estrangeiras para `tenants`, índices e `ENABLE ROW LEVEL SECURITY` nas três. Gerar a partir de `prisma migrate diff` contra o schema anterior e conferir que é só acréscimo.
- [ ] `pnpm db:push` no banco do contêiner; `T lib/producao-rls.test.ts` passa.
- [ ] Commit: `feat(flow): tabelas da ligacao, das execucoes e dos pedidos`

## Tarefa 3: configuração, assinatura e datas

Arquivos: `apps/web/flow/config.ts`, `signature.ts`, `dates.ts`, `signature.test.ts`, `dates.test.ts`.

- [ ] Testes que falham: assinatura válida; corpo adulterado, segredo errado, `t` com 6 minutos e cabeçalho malformado recusados; `wallDate('2026-12-02','14:00').toISOString() === '2026-12-02T14:00:00.000Z'`; data ou hora inválida (`2026-02-30`, `25:00`) devolve `null`; `flowConfig()` é `null` se faltar qualquer variável.
- [ ] Implementar:

```ts
// config.ts
export interface FlowConfig { url: string; connectorKey: string; signingSecret: string }

export function flowConfig(env: NodeJS.ProcessEnv = process.env): FlowConfig | null {
  const url = env.FLOW_URL?.replace(/\/$/, '');
  const connectorKey = env.FLOW_CONNECTOR_KEY;
  const signingSecret = env.FLOW_SIGNING_SECRET;
  return url && connectorKey && signingSecret ? { url, connectorKey, signingSecret } : null;
}
```

```ts
// signature.ts
import { createHmac, timingSafeEqual } from 'node:crypto';

export const sign = (secret: string, t: number, body: string) =>
  `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;

export function verify(secret: string, header: string | null, body: string, now = Date.now()): boolean {
  const match = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header ?? '');
  if (!match) return false;
  const t = Number(match[1]);
  if (Math.abs(now / 1000 - t) > 300) return false;
  const expected = Buffer.from(sign(secret, t, body).split('v1=')[1], 'hex');
  return timingSafeEqual(expected, Buffer.from(match[2], 'hex'));
}
```

```ts
// dates.ts — o banco guarda hora de parede como UTC (lib/tz.ts).
export function wallDate(date: string, time = '00:00'): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const h = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!d || !h) return null;
  const out = new Date(Date.UTC(+d[1], +d[2] - 1, +d[3], +h[1], +h[2]));
  return out.toISOString().startsWith(date) ? out : null;
}
```

- [ ] Rodar → passa. Commit: `feat(flow): configuracao, assinatura e datas`

## Tarefa 4: manifesto e ferramentas de leitura

Arquivos: `apps/web/flow/manifest.ts`, `tools.ts`, `manifest.test.ts`, `tools.db.test.ts`.

- [ ] Teste puro: versão, `describe: true`, os dois eventos, oito ferramentas, cada propriedade com `title`, ações com `kind: 'action'`, nomes `^[a-z][a-z0-9_]{0,48}$`, e `reason`/`idempotency_key` ausentes.
- [ ] `manifest.ts`:

```ts
const text = (title: string, extra: object = {}) => ({ type: 'string', title, minLength: 1, ...extra });
const tool = (
  name: string, kind: 'read' | 'action', description: string,
  properties: Record<string, object> = {}, required: string[] = [],
) => ({ name, kind, description,
  input_schema: { type: 'object', additionalProperties: false, properties, required } });

const dia = text('Dia', { pattern: '^\\d{4}-\\d{2}-\\d{2}$' });
const hora = text('Hora', { pattern: '^\\d{2}:\\d{2}$' });

export const MANIFEST = {
  version: '2026-11-30',
  describe: true,
  events: ['approval.requested', 'approval.resolved'],
  tools: [
    tool('listar_profissionais', 'read', 'Lista os profissionais e as unidades.'),
    tool('buscar_paciente', 'read', 'Procura pacientes pelo nome.',
      { nome: text('Nome', { minLength: 3 }) }, ['nome']),
    tool('horarios_livres', 'read', 'Horários livres de um profissional num dia.',
      { profissionalId: text('Profissional'), data: dia, procedimentoId: text('Procedimento'),
        unidadeId: text('Unidade') }, ['profissionalId', 'data']),
    tool('agendamentos_do_paciente', 'read', 'Próximos agendamentos de um paciente.',
      { pacienteId: text('Paciente') }, ['pacienteId']),
    tool('criar_agendamento', 'action', 'Marcar um horário.',
      { pacienteId: text('Paciente'), profissionalId: text('Profissional'), data: dia, hora,
        procedimentoId: text('Procedimento'), unidadeId: text('Unidade') },
      ['pacienteId', 'profissionalId', 'data', 'hora']),
    tool('remarcar_agendamento', 'action', 'Mudar o horário de um agendamento.',
      { agendamentoId: text('Agendamento'), data: dia, hora }, ['agendamentoId', 'data', 'hora']),
    tool('confirmar_agendamento', 'action', 'Confirmar um agendamento.',
      { agendamentoId: text('Agendamento') }, ['agendamentoId']),
    tool('cancelar_agendamento', 'action', 'Cancelar um agendamento.',
      { agendamentoId: text('Agendamento'), motivo: text('Motivo', { maxLength: 200 }) },
      ['agendamentoId']),
  ],
};
```

- [ ] Teste de banco que falha: duas clínicas; cada leitura só enxerga a própria; `buscar_paciente` devolve só `id`, `nome`, `numero`, ignora apagados e inativos, no máximo 10; `horarios_livres` respeita expediente, almoço, bloqueio, agendamento existente e não oferece passado; clínica com duas unidades sem `unidadeId` → `unit_required`.
- [ ] `tools.ts`, começo:

```ts
import 'server-only';
import { getTenantClient, prisma } from '@clinicaiq/db';
import { freeSlots, clinicNow } from '@/lib/availability';
import { listUnits } from '@/lib/units';
import { mainUnit } from '@/lib/unit-rules';
import { buildWorkingHoursMap } from '@/lib/working-hours';
import { readAgendaRules } from '@/lib/agenda-rules';
import { wallDate } from './dates';

export type Result =
  | { ok: true; data: unknown; summary?: string }
  | { ok: false; error: { code: string; message: string } };

export const fail = (code: string, message: string): Result => ({ ok: false, error: { code, message } });

export async function unitFor(tenantId: string, unidadeId?: string) {
  const all = await listUnits(tenantId);
  const active = all.filter((u) => u.active);
  const unit = unidadeId ? active.find((u) => u.id === unidadeId) : active.length === 1 ? active[0] : null;
  return unit ? { unit, main: mainUnit(all)! } : null;
}

/** Expediente do profissional no dia, e o que já está ocupado, em minutos. */
export async function dayOf(
  tenantId: string, professionalId: string, date: string,
  onde: NonNullable<Awaited<ReturnType<typeof unitFor>>>, ignoreId?: string,
) {
  const from = wallDate(date)!;
  const to = new Date(from.getTime() + 24 * 60 * 60 * 1000);
  const window = { professionalId, startTime: { lt: to }, endTime: { gt: from } };
  const db = getTenantClient(tenantId);
  const [map, appts, blocks] = await Promise.all([
    buildWorkingHoursMap(tenantId, [professionalId], {
      unitId: onde.unit.id, mainId: onde.main.id, businessHours: onde.unit.businessHours }),
    db.appointment.findMany({
      where: { ...window, status: { notIn: ['CANCELLED', 'MISSED'] },
        ...(ignoreId ? { NOT: { id: ignoreId } } : {}) },
      select: { startTime: true, endTime: true } }),
    db.blockedSlot.findMany({ where: window, select: { startTime: true, endTime: true } }),
  ]);
  const minutes = (d: Date) => Math.min(1440, Math.max(0, Math.round((d.getTime() - from.getTime()) / 60000)));
  const busy: [number, number][] = [...appts, ...blocks].map((x) => [minutes(x.startTime), minutes(x.endTime)]);
  return { day: map[professionalId]?.[from.getUTCDay()] ?? null, busy };
}

export async function horariosLivres(tenantId: string, args: {
  profissionalId: string; data: string; procedimentoId?: string; unidadeId?: string;
}): Promise<Result> {
  if (!wallDate(args.data)) return fail('not_found', 'dia inválido');
  const onde = await unitFor(tenantId, args.unidadeId);
  if (!onde) return fail('unit_required', 'informe a unidade');
  const db = getTenantClient(tenantId);
  const [pro, proc, tenant] = await Promise.all([
    db.professional.findFirst({ where: { id: args.profissionalId, active: true }, select: { id: true } }),
    args.procedimentoId
      ? db.procedure.findFirst({ where: { id: args.procedimentoId, active: true }, select: { durationMinutes: true } })
      : null,
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } }),
  ]);
  if (!pro || (args.procedimentoId && !proc)) return fail('not_found', 'profissional ou procedimento não encontrado');
  const rules = readAgendaRules(tenant?.settings);
  const duracao = proc?.durationMinutes || rules.defaultDurationMinutes;
  const agora = clinicNow();
  if (args.data < agora.date) return { ok: true, data: { horarios: [] } };
  const { day, busy } = await dayOf(tenantId, pro.id, args.data, onde);
  const horarios = freeSlots({ day, busy, durationMin: duracao, stepMin: duracao,
    notBeforeMin: args.data === agora.date ? agora.minutes : 0 });
  return { ok: true, data: { horarios, duracaoMinutos: duracao } };
}
```

`listarProfissionais`, `buscarPaciente` e `agendamentosDoPaciente` seguem o mesmo molde: `getTenantClient`, `select` explícito (`id`, `name`, `controlNumber`; nunca campos cifrados), filtro por `deletedAt: null` e `active: true`, e `take`. `buscarPaciente` usa a busca por palavras de `searchPatients`. `agendamentosDoPaciente` filtra `startTime` maior que o agora de parede (`wallDate(agora.date, hh:mm)`), devolve `id`, `data`, `hora` (`wallClockTime`), `profissional` e `situacao`.
- [ ] Rodar → passa. Commit: `feat(flow): manifesto e ferramentas de leitura da agenda`

## Tarefa 5: ações e sem repetir

Arquivos: `apps/web/flow/actions.ts`, `execute.ts`, `execute.db.test.ts`.

- [ ] Testes de banco que falham, um por código: `slot_taken` (mesmo com `allowOverlap`), `blocked_slot`, `outside_hours` (fora do expediente e no almoço), `past_time`, `not_found` (id de outra clínica), `invalid_state` (confirmar cancelado), `subscription_blocked`, `not_enabled` (sem ligação ou desligada). Sucesso de cada ação com `summary` sem nome. **O mesmo `actionId` duas vezes** cria um agendamento só e devolve a mesma resposta; duas execuções em paralelo para o mesmo horário resultam em uma criada e um `slot_taken`.
- [ ] `actions.ts` (cada função recebe a transação):

```ts
async function checkSlot(
  tx: Tx, tenantId: string, professionalId: string, day: DaySchedule | null,
  start: Date, end: Date, ignoreId?: string,
): Promise<Result | null> {
  const agora = clinicNow();
  const agoraParede = wallDate(agora.date)!.getTime() + agora.minutes * 60000;
  if (start.getTime() < agoraParede) return fail('past_time', 'esse horário já passou');
  const from = start.getUTCHours() * 60 + start.getUTCMinutes();
  const to = from + (end.getTime() - start.getTime()) / 60000;
  // freeSlots com um único início possível: vale a mesma regra de expediente e almoço da oferta.
  const fits = day && freeSlots({ day: { ...day, start: toHHmm(Math.max(from, toMin(day.start))) },
    busy: [], durationMin: to - from, stepMin: 1440 }).includes(toHHmm(from));
  if (!fits) return fail('outside_hours', 'fora do expediente');
  // O agente nunca faz encaixe, mesmo que a clínica permita na tela.
  if (await findConflict(tx, tenantId, professionalId, start, end, ignoreId)) return fail('slot_taken', 'horário ocupado');
  if (await findBlocked(tx, tenantId, professionalId, start, end)) return fail('blocked_slot', 'horário bloqueado');
  return null;
}
```

`toMin` é `timeToMin` de `lib/schedule`, e `toHHmm` formata minutos. `criar` valida paciente (ativo, não apagado), profissional, procedimento e unidade com `tenantId`; trava `SELECT pg_advisory_xact_lock(hashtext(${tenantId + ':' + professionalId}))`; roda `checkSlot`; cria com `tenantId`, `unitId`, `createdById: null`. `remarcar`, `confirmar` e `cancelar` buscam `{ id, tenantId, status: { in: ['SCHEDULED','CONFIRMED','RESCHEDULED'] } }` futuro (inexistente → `not_found`; outra situação → `invalid_state`); remarcar mantém a duração e a situação. Cada uma devolve `{ result, event }`, em que `event` é a chamada de `notifyCrm` para rodar depois da transação (ou nada, em erro).

**Dentro da transação, só `tx`.** Com `connection_limit=1`, comum em ambiente serverless, uma consulta fora de `tx` espera a própria transação e estoura o prazo. Por isso `writeBlocked`, `unitFor` e `buildWorkingHoursMap` rodam **antes** da transação, e `checkSlot` recebe o expediente do dia (`day`) já lido, em vez de chamar `dayOf`. Os conflitos são conferidos com `findConflict(tx, …)`. `remarcar` trava o profissional como `criar`. Teste com `connection_limit=1` na `DATABASE_URL`. Summaries: `Agendamento criado para dd/mm às HH:mm`, `Agendamento remarcado para …`, `Agendamento confirmado`, `Agendamento cancelado`.

- [ ] `execute.ts`:

```ts
export async function execute(tenantId: string, tool: string, args: any, actionId: string): Promise<Result> {
  if (await writeBlocked(tenantId) && ACTIONS[tool]) return fail('subscription_blocked', 'assinatura com pendência');
  if (READS[tool]) return READS[tool](tenantId, args);
  const action = ACTIONS[tool];
  if (!action) return fail('not_found', 'ferramenta desconhecida');

  // Tudo o que não usa `tx` é lido antes: expediente do dia, unidade e duração.
  const prepared = await action.prepare(tenantId, args);
  if ('ok' in prepared) return prepared;
  let after_: (() => Promise<void>) | null = null;
  const result = await prisma.$transaction(async (tx) => {
    // Trava pelo actionId: uma segunda entrega espera e depois encontra a resposta.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${actionId}))`;
    const done = await tx.flowExecution.findUnique({ where: { actionId } });
    if (done) return done.tenantId === tenantId ? (done.response as unknown as Result) : fail('not_found', 'ação desconhecida');
    const outcome = await action.run(tx, tenantId, args, prepared);
    after_ = outcome.event ?? null;
    await tx.flowExecution.create({ data: { tenantId, actionId, response: outcome.result as object } });
    return outcome.result;
  }, { timeout: 10_000 });
  if (after_) await (after_ as () => Promise<void>)();
  return result;
}
```

A resposta guardada tem só `ok`, `data.id`, `summary` ou `error`.
- [ ] Rodar → passa. Commit: `feat(flow): marcar, remarcar, confirmar e cancelar sem repetir`

## Tarefa 6: rotas, avisos e descrição

Arquivos: `apps/web/flow/http.ts`, `events.ts`, `describe.ts`, `app/api/flow/{manifest,execute,events,describe}/route.ts`, `middleware.ts`, `routes.db.test.ts`.

- [ ] Testes que falham, chamando os handlers: sem as variáveis → 404 nas quatro; assinatura errada → 401; corpo > 100 KB → 413; `external_ref` sem ligação → `not_enabled`; `approval.requested` grava, repetido não duplica; `approval.resolved` antes do pedido grava já resolvido e o pedido atrasado não reabre; `describe` devolve Paciente, Profissional e Quando, nada de outra clínica.
- [ ] `http.ts`:

```ts
export async function signed(request: Request): Promise<{ body: string } | Response> {
  const config = flowConfig();
  if (!config) return new Response(null, { status: 404 });
  const body = await request.text();
  if (body.length > 100_000) return new Response(null, { status: 413 });
  if (!verify(config.signingSecret, request.headers.get('flow-signature'), body)) {
    return new Response(null, { status: 401 });
  }
  return { body };
}

export const tenantOf = async (externalRef: unknown) =>
  typeof externalRef === 'string'
    ? (await prisma.flowConnection.findFirst({ where: { tenantId: externalRef, disabledAt: null } }))?.tenantId ?? null
    : null;
```

Cada rota: `const checked = await signed(request); if (checked instanceof Response) return checked;`, `JSON.parse`, `tenantOf(payload.external_ref)` (o manifesto não precisa). `manifest` é `GET` e assina o corpo vazio. `execute` responde sempre 200 com o `Result`.
- [ ] `events.ts`: `approval.requested` → `createMany({ data: [{tenantId, approvalId, expiresAt}], skipDuplicates: true })`; `approval.resolved` → se existe, `updateMany` com `resolvedAt`; senão, cria já resolvido. Os avisos usam `data.external_ref`.
- [ ] `describe.ts`: por ferramenta, ler com `tenantId` e devolver linhas: Paciente (`name`), Profissional, Quando (`dd/mm/aaaa às HH:mm` de parede), Novo horário (remarcar), Motivo (cancelar). Não achou → `[{label: 'Agendamento', value: 'não encontrado'}]`.
- [ ] `middleware.ts`: acrescentar `'/api/flow/manifest'`, `'/api/flow/execute'`, `'/api/flow/events'`, `'/api/flow/describe'` à lista pública. **Não** usar `/api/flow(.*)`.
- [ ] Rodar → passa. Commit: `feat(flow): rotas assinadas, avisos e descricao do pedido`

## Tarefa 7: faixa, botão e ativação

Arquivos: `apps/web/flow/panel.ts`, `app/api/flow/open/route.ts`, `components/flow-banner.tsx`, `app/(app)/layout.tsx`, `packages/db/prisma/flow-enable.ts`, `flow/panel.db.test.ts`.

- [ ] Testes que falham: `pendingFor(tenantId, role)` conta só não resolvidos e dentro do prazo, 0 para recepção e profissional, sem configuração ou sem ligação; `panelLink` envia `{person: {ref: user.id, name}}` com a chave de conector (fetch simulado) e devolve `null` em erro.
- [ ] `panel.ts`:

```ts
export async function pendingFor(tenantId: string, role: Role): Promise<number> {
  if (!flowConfig() || !['OWNER', 'ADMIN'].includes(role)) return 0;
  const link = await prisma.flowConnection.findFirst({ where: { tenantId, disabledAt: null } });
  if (!link) return 0;
  return getTenantClient(tenantId).flowApproval.count({
    where: { resolvedAt: null, expiresAt: { gt: new Date() } } });
}

export async function panelLink(accountId: string, person: { ref: string; name: string }) {
  const config = flowConfig();
  if (!config) return null;
  try {
    const res = await fetch(`${config.url}/v1/connector/accounts/${accountId}/panel-links`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.connectorKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ person }),
      signal: AbortSignal.timeout(5000),
    });
    return res.ok ? ((await res.json()) as { url: string }).url : null;
  } catch {
    return null;
  }
}
```

(`approvalId` guarda o `apr_…`; `expiresAt` é instante real, não hora de parede.)
- [ ] `open/route.ts` (POST, protegida pelo Clerk): `currentAccess()`; só `OWNER`/`ADMIN`; busca o nome do usuário e a ligação; `panelLink`; sucesso → `NextResponse.redirect(url, 303)`; falha → texto "Não foi possível abrir o painel. Tente de novo." com 502. Conferir o cabeçalho `Origin` contra o host.
- [ ] `flow-banner.tsx` (server component): se `pendingFor > 0`, faixa com "N pedido(s) esperando sua decisão" e `<form action="/api/flow/open" method="post" target="_blank"><Button type="submit">Ver pedidos</Button></form>`. No `layout.tsx`, antes de `{children}`, com falha engolida para nunca derrubar a tela.
- [ ] `flow-enable.ts`, no padrão de `crm-enable.ts`: acha a clínica, `POST /v1/connector/accounts` `{name, external_ref: tenant.id}`, grava `flowConnection` e `auditLog`, imprime a `admin_key` uma vez; `--off` preenche `disabledAt`; religar uma ligação desativada só limpa `disabledAt`.
- [ ] Rodar, `pnpm typecheck`, `pnpm lint`. Commit: `feat(flow): faixa de pedidos, botao do painel e ativacao por clinica`

## Tarefa 8: roteiro

- [ ] Flow local (compose do Flow, banco descartável), `create-connector dreamclin --base-url http://<web>/api`, `sync-connector`.
- [ ] DreamClin no contêiner com as três variáveis, clínica de teste com dados fictícios, `flow-enable`.
- [ ] Agente de teste com regras: leituras liberadas, `criar` liberado, `cancelar` com aprovação. Conferir: horários, marcar, remarcar, confirmar, cancelar com aprovação.
- [ ] Sem login do Clerk não há como ver a faixa no navegador: conferir `pendingFor` e `/api/flow/open` pelos testes, e **dizer no relatório que a faixa não foi vista na tela**.
- [ ] Sem as variáveis: rotas 404 e suíte igual à linha de base.
- [ ] Atualizar o cofre (README e decisão 0006) e relatar.
