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

const prisma = new PrismaClient();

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
    console.log(`Flow desligado para ${tenant.name}.`);
    return;
  }
  if (tenant.flowConnection) {
    await prisma.flowConnection.update({ where: { tenantId: tenant.id }, data: { disabledAt: null } });
    await audit('flow.enabled');
    console.log(`Flow religado para ${tenant.name} (conta ${tenant.flowConnection.accountId}).`);
    return;
  }

  const url = process.env.FLOW_URL?.replace(/\/$/, '');
  const key = process.env.FLOW_CONNECTOR_KEY;
  if (!url || !key) throw new Error('Defina FLOW_URL e FLOW_CONNECTOR_KEY.');
  const res = await fetch(`${url}/v1/connector/accounts`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: tenant.name, external_ref: tenant.id }),
  });
  if (!res.ok) throw new Error(`O Flow recusou: ${res.status} ${await res.text()}`);
  const account = (await res.json()) as { account_id: string; admin_key: string };
  await prisma.flowConnection.create({ data: { tenantId: tenant.id, accountId: account.account_id } });
  await audit('flow.enabled');
  console.log(`Flow ligado para ${tenant.name}. Conta: ${account.account_id}`);
  console.log(`Chave admin (aparece só agora, não é guardada): ${account.admin_key}`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
