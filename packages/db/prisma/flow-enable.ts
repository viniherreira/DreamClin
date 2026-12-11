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
import { prisma } from '../src/client';
import { desligarLigacao, ligarClinica } from '../src/flow-link';

const ASSISTENTE = {
  criado: 'Assistente: agente criado, só com consultas.',
  ja_tem: 'Assistente: já tem agente.',
  sem_chave_mestra: 'Assistente: defina ENCRYPTION_MASTER_KEY e rode de novo.',
};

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

  if (flag === '--off') {
    if (tenant.flowConnection) await desligarLigacao(tenant.id, tenant.flowConnection.accountId);
    console.log(`riaflo desligado para ${tenant.name}.`);
    return;
  }

  const url = process.env.FLOW_URL?.replace(/\/$/, '');
  const connectorKey = process.env.FLOW_CONNECTOR_KEY;
  if (!url || !connectorKey) throw new Error('Defina FLOW_URL e FLOW_CONNECTOR_KEY.');
  const { accountId, adminKey, assistente } = await ligarClinica({
    tenantId: tenant.id,
    url,
    connectorKey,
    masterKey: process.env.ENCRYPTION_MASTER_KEY,
  });
  console.log(`riaflo ligado para ${tenant.name}. Conta: ${accountId}`);
  if (adminKey) console.log(`Chave admin (aparece só agora, não é guardada): ${adminKey}`);
  console.log(ASSISTENTE[assistente]);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
