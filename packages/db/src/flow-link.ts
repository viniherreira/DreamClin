/**
 * A ligação de uma clínica com a conta dela no riaflo. Usada pelos avisos de
 * conexão do app e pelo `prisma/flow-enable.ts`, para os dois fazerem igual.
 */
import { prisma } from './client';
import { encrypt } from './encryption';

/** As consultas liberadas ao assistente. Nenhuma ação: ele só lê. */
export const LEITURAS_DO_ASSISTENTE = [
  'listar_profissionais', 'listar_procedimentos', 'agenda_do_dia', 'horarios_livres', 'agendamentos_do_paciente',
  'buscar_paciente', 'faturamento', 'saldo_devedor', 'buscar_orcamentos', 'listar_leads',
];

export interface Riaflo {
  url: string;
  connectorKey: string;
}

export type Assistente = 'criado' | 'ja_tem' | 'sem_chave_mestra';

const post = (url: string, key: string, body?: object) =>
  fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });

const audit = (tenantId: string, action: string, userId?: string) =>
  prisma.auditLog.create({ data: { tenantId, userId, action, entity: 'FlowConnection', entityId: tenantId } });

/**
 * Grava (ou religa) a ligação. Conta diferente da anterior descarta a chave do
 * assistente, que é da conta velha. Uma conta do riaflo só liga uma clínica por
 * vez: a ligação antiga dela com outra clínica sai.
 */
export async function guardarLigacao(tenantId: string, accountId: string): Promise<void> {
  const [atual, deOutra] = await Promise.all([
    prisma.flowConnection.findUnique({ where: { tenantId } }),
    prisma.flowConnection.findUnique({ where: { accountId } }),
  ]);
  if (deOutra && deOutra.tenantId !== tenantId) {
    await prisma.flowConnection.delete({ where: { id: deOutra.id } });
    if (!deOutra.disabledAt) await audit(deOutra.tenantId, 'flow.disabled');
  }
  if (!atual) {
    await prisma.flowConnection.create({ data: { tenantId, accountId } });
  } else if (atual.accountId !== accountId || atual.disabledAt) {
    await prisma.flowConnection.update({
      where: { tenantId },
      data: { accountId, disabledAt: null, ...(atual.accountId !== accountId && { assistantKeyEncrypted: null }) },
    });
  } else {
    return;
  }
  await audit(tenantId, 'flow.enabled');
}

/** Desliga a ligação daquela conta e fecha os pedidos que estavam esperando. */
export async function desligarLigacao(tenantId: string, accountId: string, userId?: string): Promise<void> {
  const agora = new Date();
  const { count } = await prisma.flowConnection.updateMany({
    where: { tenantId, accountId, disabledAt: null },
    data: { disabledAt: agora },
  });
  if (count === 0) return;
  await prisma.flowApproval.updateMany({ where: { tenantId, resolvedAt: null }, data: { resolvedAt: agora } });
  await audit(tenantId, 'flow.disabled', userId);
}

/** Cria o agente do assistente e guarda a chave dele cifrada. A chave admin não é guardada. */
export async function criarAssistente(
  riaflo: Riaflo,
  { tenantId, accountId, masterKey, adminKey }: { tenantId: string; accountId: string; masterKey?: string; adminKey?: string },
): Promise<Assistente> {
  const link = await prisma.flowConnection.findUnique({ where: { tenantId }, select: { assistantKeyEncrypted: true } });
  if (link?.assistantKeyEncrypted) return 'ja_tem';
  if (!masterKey) return 'sem_chave_mestra';
  let admin = adminKey;
  if (!admin) {
    const keys = await post(`${riaflo.url}/v1/connector/accounts/${accountId}/keys`, riaflo.connectorKey);
    if (!keys.ok) throw new Error(`O riaflo recusou a chave: ${keys.status}`);
    admin = ((await keys.json()) as { admin_key: string }).admin_key;
  }
  const res = await post(`${riaflo.url}/v1/agents`, admin, {
    name: 'assistente-da-equipe',
    rules: LEITURAS_DO_ASSISTENTE.map((t) => ({ tool: `dreamclin.${t}`, mode: 'allow' })),
  });
  if (!res.ok) throw new Error(`O riaflo não criou o agente (${res.status}): sincronize o conector e tente de novo.`);
  const { key } = (await res.json()) as { key: string };
  await prisma.flowConnection.updateMany({
    where: { tenantId, accountId, assistantKeyEncrypted: null },
    data: { assistantKeyEncrypted: encrypt(key, masterKey, tenantId) },
  });
  return 'criado';
}

/**
 * O caminho do script: religa a conta que a clínica já tinha, se o riaflo ainda
 * a reconhece; senão pede uma. `adminKey` só volta quando a conta foi pedida agora.
 */
export async function ligarClinica({
  tenantId,
  url,
  connectorKey,
  masterKey,
}: Riaflo & { tenantId: string; masterKey?: string }): Promise<{ accountId: string; adminKey?: string; assistente: Assistente }> {
  const riaflo = { url, connectorKey };
  const keysDe = (accountId: string) => post(`${url}/v1/connector/accounts/${accountId}/keys`, connectorKey);
  const ligar = async (accountId: string, adminKey: string) => {
    await guardarLigacao(tenantId, accountId);
    return criarAssistente(riaflo, { tenantId, accountId, masterKey, adminKey });
  };

  const atual = await prisma.flowConnection.findUnique({ where: { tenantId }, select: { accountId: true } });
  if (atual) {
    const keys = await keysDe(atual.accountId);
    if (keys.ok) {
      const { admin_key } = (await keys.json()) as { admin_key: string };
      return { accountId: atual.accountId, assistente: await ligar(atual.accountId, admin_key) };
    }
    // 404: a clínica foi desconectada no riaflo; pede uma conta como se fosse nova.
    if (keys.status !== 404) throw new Error(`O riaflo recusou a chave: ${keys.status}`);
  }

  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } });
  if (!tenant) throw new Error('Clínica não encontrada.');
  const res = await post(`${url}/v1/connector/accounts`, connectorKey, { name: tenant.name, external_ref: tenantId });
  const answer = (await res.json().catch(() => null)) as {
    account_id?: string;
    admin_key?: string;
    error?: { account_id?: string };
  } | null;
  let accountId = answer?.account_id;
  let adminKey = answer?.admin_key;
  if (res.status === 409 && answer?.error?.account_id) {
    // A conta já existe no riaflo e não foi gravada aqui: aproveita.
    accountId = answer.error.account_id;
    const keys = await keysDe(accountId);
    if (!keys.ok) throw new Error(`O riaflo recusou a chave: ${keys.status}`);
    adminKey = ((await keys.json()) as { admin_key: string }).admin_key;
  }
  if (!accountId || !adminKey) throw new Error(`O riaflo recusou: ${res.status} ${JSON.stringify(answer)}`);
  return { accountId, adminKey, assistente: await ligar(accountId, adminKey) };
}
