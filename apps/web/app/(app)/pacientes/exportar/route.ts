import { NextResponse } from 'next/server';
import { decrypt, getTenantClient, prisma } from '@clinicaiq/db';
import { currentAccess } from '@/lib/guard';
import { hasCapability } from '@/lib/access';
import { pacienteAgendaEnabled } from '@/lib/feature-flags';
import { patientFiltersWhere, readPatientFilters } from '@/lib/patient-filters';
import { SEX_OPTIONS, priorityLabel } from '@/lib/patient-fields';
import { toCsv } from '@/lib/csv';
import { clinicToday, wallDateBR } from '@/lib/tz';

export const runtime = 'nodejs';

const EXPORT_PAGE = 5000;
export const dynamic = 'force-dynamic';

/**
 * Exporta a lista de pacientes (com os filtros da tela) em CSV para o Excel.
 * Só quem tem `pacientes_exportar` (dono e administrador; a recepção se a
 * clínica liberar). Cada exportação fica no registro de atividades.
 */
export async function GET(req: Request) {
  const acesso = await currentAccess();
  if (!acesso) return new NextResponse('Entre de novo.', { status: 401 });
  const { tenantId, userId } = acesso;
  if (!(await pacienteAgendaEnabled(tenantId))) return new NextResponse('Indisponível.', { status: 404 });
  if (!(await hasCapability(tenantId, 'pacientes_exportar'))) return new NextResponse('Seu perfil não exporta pacientes.', { status: 403 });

  const url = new URL(req.url);
  const filtros = readPatientFilters(Object.fromEntries(url.searchParams));
  const termo = filtros.q;
  const busca = termo
    ? {
        OR: [
          { name: { contains: termo, mode: 'insensitive' as const } },
          { socialName: { contains: termo, mode: 'insensitive' as const } },
          { email: { contains: termo, mode: 'insensitive' as const } },
          ...(/^\d+$/.test(termo) ? [{ controlNumber: Number(termo) }] : []),
        ],
      }
    : {};
  const hoje = new Date(`${clinicToday()}T00:00:00.000Z`);
  // Em páginas, pela ordem do nome (e do id, para desempatar): a lista sai
  // inteira, sem o teto de 20 mil que cortava a exportação calado.
  const db = getTenantClient(tenantId);
  const where = { deletedAt: null, AND: [busca, patientFiltersWhere(filtros, hoje)] };
  const select = {
    id: true,
    controlNumber: true,
    name: true,
    socialName: true,
    phoneEncrypted: true,
    email: true,
    birthDate: true,
    gender: true,
    city: true,
    state: true,
    active: true,
    priority: true,
    priorityType: true,
    origin: { select: { name: true } },
    createdAt: true,
  } as const;
  const pagina = (cursor: string | null) =>
    db.patient.findMany({
      where,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: EXPORT_PAGE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select,
    });
  const rows: Awaited<ReturnType<typeof pagina>> = [];
  for (let cursor: string | null = null; ; ) {
    const lote = await pagina(cursor);
    rows.push(...lote);
    if (lote.length < EXPORT_PAGE) break;
    cursor = lote[lote.length - 1].id;
  }
  const key = process.env.ENCRYPTION_MASTER_KEY ?? '';
  const telefone = (c: string | null) => {
    if (!c) return '';
    try {
      return decrypt(c, key, tenantId);
    } catch {
      return '';
    }
  };
  const csv = toCsv(
    ['Nº', 'Nome', 'Nome social', 'Celular', 'E-mail', 'Nascimento', 'Sexo', 'Cidade', 'UF', 'Situação', 'Prioritário', 'Origem', 'Cadastrado em'],
    rows.map((p) => [
      p.controlNumber,
      p.name,
      p.socialName ?? '',
      telefone(p.phoneEncrypted),
      p.email ?? '',
      p.birthDate ? wallDateBR(p.birthDate) : '',
      SEX_OPTIONS.find((s) => s.value === p.gender)?.label ?? '',
      p.city ?? '',
      p.state ?? '',
      p.active ? 'Ativo' : 'Inativo',
      p.priority ? priorityLabel(p.priorityType) : '',
      p.origin?.name ?? '',
      p.createdAt.toISOString().slice(0, 10),
    ]),
  );
  await prisma.auditLog.create({
    data: { tenantId, userId, action: 'PATIENTS_EXPORTED', entity: 'Patient', entityId: 'lista', metadata: { total: rows.length } },
  });
  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="pacientes-${clinicToday()}.csv"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
