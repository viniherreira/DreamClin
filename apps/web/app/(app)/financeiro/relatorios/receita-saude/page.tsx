import { redirect } from 'next/navigation';
import { prisma } from '@clinicaiq/db';
import { healthProfessionals, healthReceiptOn, healthReceipts, lastExport } from '@/fin/health-receipt';
import { finPage } from '@/fin/page';
import { onlyDigits } from '@/lib/document';
import { addMonths } from '@/lib/financeiro/dates';
import { isMonth } from '@/lib/financeiro/health-receipt';
import { clinicToday } from '@/lib/tz';
import { ReportShell } from '../layout-parts';
import { HealthReceiptView } from './view';

export const metadata = { title: 'Receita Saúde' };

export default async function ReceitaSaudePage({ searchParams }: { searchParams: Promise<{ profissional?: string; mes?: string }> }) {
  const { ctx, nav } = await finPage('fin_relatorios');
  if (!(await healthReceiptOn(ctx.tenantId))) redirect('/financeiro/relatorios');
  const sp = await searchParams;
  const hoje = clinicToday();
  // O mês que já fechou é o que se declara: abre nele.
  const mes = isMonth(sp.mes) && sp.mes <= hoje.slice(0, 7) ? sp.mes : addMonths(`${hoje.slice(0, 7)}-01`, -1).slice(0, 7);
  const [profissionais, clinica] = await Promise.all([healthProfessionals(ctx), prisma.tenant.findUnique({ where: { id: ctx.tenantId }, select: { document: true } })]);
  const prof = profissionais.find((p) => p.id === sp.profissional) ?? profissionais.find((p) => p.active) ?? profissionais[0] ?? null;
  const [dados, baixado] = prof ? await Promise.all([healthReceipts(ctx, { id: prof.id, occupation: prof.occupation ?? prof.suggested }, mes), lastExport(ctx.tenantId, prof.id, mes)]) : [{ lines: [], left: [] }, null];

  return (
    <ReportShell title="Receita Saúde" description="O arquivo com os recebimentos do mês, para o profissional que atende como pessoa física importar no Carnê-Leão." nav={nav}>
      <HealthReceiptView
        key={`${prof?.id}-${mes}`}
        today={hoje}
        month={mes}
        clinicHasCnpj={onlyDigits(clinica?.document ?? '').length === 14}
        canEdit={ctx.can('fin_config')}
        professionals={profissionais.map((p) => ({ id: p.id, name: p.active ? p.name : `${p.name} (inativo)` }))}
        professional={prof && { id: prof.id, name: prof.name, cpfEnd: prof.cpf ? onlyDigits(prof.cpf).slice(-2) : null, occupation: prof.occupation, suggested: prof.suggested, registry: prof.registry }}
        lines={dados.lines.map((l) => ({ key: l.ids[0], paidOn: l.paidOn, cents: l.cents, patient: l.patient.name, payer: l.payer.cpf === l.patient.cpf ? null : l.payer.name, description: l.description }))}
        left={dados.left}
        exported={baixado && { at: baixado.at.toISOString(), by: baixado.by }}
      />
    </ReportShell>
  );
}
