/**
 * Liga (ou desliga) uma clínica ao Flow, a camada que controla o que um agente
 * de IA pode fazer. Decisão nossa, por clínica, registrada na auditoria.
 *
 *   FLOW_URL=… FLOW_CONNECTOR_KEY=… pnpm --filter @clinicaiq/db exec tsx prisma/flow-enable.ts <slug-ou-id>
 *   pnpm --filter @clinicaiq/db exec tsx prisma/flow-enable.ts <slug-ou-id> --off
 *
 * ATENÇÃO: o agente recebe nomes de pacientes. Antes de ligar uma clínica real,
 * rever a LGPD (ver docs/specs/2026-11-30-conector-flow-design.md).
 */
import { PrismaClient } from '@prisma/client';
import { encrypt } from '../src/encryption';

const prisma = new PrismaClient();

/** As consultas liberadas ao assistente. Nenhuma ação: ele só lê. */
const LEITURAS = [
  'listar_profissionais', 'listar_procedimentos', 'agenda_do_dia', 'horarios_livres', 'agendamentos_do_paciente',
  'buscar_paciente', 'faturamento', 'saldo_devedor', 'buscar_orcamentos', 'listar_leads',
];

/** Cria o agente do assistente e guarda a chave dele cifrada. A chave admin não é guardada. */
async function ligarAssistente(tenantId: string, accountId: string, adminKey?: string) {
  const mestra = process.env.ENCRYPTION_MASTER_KEY;
  const url = process.env.FLOW_URL?.replace(/\/$/, '');
  const key = process.env.FLOW_CONNECTOR_KEY;
  const link = await prisma.flowConnection.findUnique({ where: { tenantId }, select: { assistantKeyEncrypted: true } });
  if (link?.assistantKeyEncrypted) return console.log('Assistente: já tem agente.');
  if (!mestra || !url || !key) {
    return console.log('Assistente: defina FLOW_URL, FLOW_CONNECTOR_KEY e ENCRYPTION_MASTER_KEY e rode de novo.');
  }
  let admin = adminKey;
  if (!admin) {
    const keys = await fetch(`${url}/v1/connector/accounts/${accountId}/keys`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!keys.ok) throw new Error(`O riaflo recusou a chave: ${keys.status}`);
    admin = ((await keys.json()) as { admin_key: string }).admin_key;
  }
  const res = await fetch(`${url}/v1/agents`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'assistente-da-equipe',
      rules: LEITURAS.map((t) => ({ tool: `dreamclin.${t}`, mode: 'allow' })),
    }),
  });
  if (!res.ok) throw new Error(`O riaflo não criou o agente (${res.status}): sincronize o conector e rode de novo.`);
  const { key: agentKey } = (await res.json()) as { key: string };
  await prisma.flowConnection.update({
    where: { tenantId },
    data: { assistantKeyEncrypted: encrypt(agentKey, mestra, tenantId) },
  });
  console.log('Assistente: agente criado, só com consultas.');
}

async function main() {
  const [alvo, flag] = process.argv.slice(2);
  if (!alvo) {
    console.error('Uso: tsx prisma/flow-enable.ts <slug-ou-id-da-clinica> [--off]');
    process.exit(1);
  }
  const tenant = await prisma.tenant.findFirst({
    where: { OR: [{ id: alvo }, { slug: alvo }] },
    select: { id: true, name: true, flowConnection: true },
  });
  if (!tenant) throw new Error(`Clínica não encontrada: ${alvo}`);
  const audit = (action: string) =>
    prisma.auditLog.create({
      data: { tenantId: tenant.id, action, entity: 'FlowConnection', entityId: tenant.id },
    });

  if (flag === '--off') {
    await prisma.flowConnection.updateMany({ where: { tenantId: tenant.id }, data: { disabledAt: new Date() } });
    await audit('flow.disabled');
    console.log(`riaflo desligado para ${tenant.name}.`);
    return;
  }
  if (tenant.flowConnection) {
    await prisma.flowConnection.update({ where: { tenantId: tenant.id }, data: { disabledAt: null } });
    await audit('flow.enabled');
    console.log(`riaflo religado para ${tenant.name} (conta ${tenant.flowConnection.accountId}).`);
    await ligarAssistente(tenant.id, tenant.flowConnection.accountId);
    return;
  }

  const url = process.env.FLOW_URL?.replace(/\/$/, '');
  const key = process.env.FLOW_CONNECTOR_KEY;
  if (!url || !key) throw new Error('Defina FLOW_URL e FLOW_CONNECTOR_KEY.');
  const call = (path: string, body?: object) =>
    fetch(`${url}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
  const res = await call('/v1/connector/accounts', { name: tenant.name, external_ref: tenant.id });
  let account: { account_id: string; admin_key: string };
  const answer = await res.json().catch(() => null);
  if (res.ok) {
    account = answer;
  } else if (res.status === 409 && answer?.error?.account_id) {
    // A conta nasceu numa tentativa anterior que não chegou a gravar aqui: aproveita.
    const keys = await call(`/v1/connector/accounts/${answer.error.account_id}/keys`);
    if (!keys.ok) throw new Error(`O riaflo recusou a chave: ${keys.status}`);
    account = { account_id: answer.error.account_id, admin_key: (await keys.json()).admin_key };
  } else {
    throw new Error(`O riaflo recusou: ${res.status} ${JSON.stringify(answer)}`);
  }
  await prisma.flowConnection.create({ data: { tenantId: tenant.id, accountId: account.account_id } });
  await audit('flow.enabled');
  console.log(`riaflo ligado para ${tenant.name}. Conta: ${account.account_id}`);
  console.log(`Chave admin (aparece só agora, não é guardada): ${account.admin_key}`);
  await ligarAssistente(tenant.id, account.account_id, account.admin_key);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
