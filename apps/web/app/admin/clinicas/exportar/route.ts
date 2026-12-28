import { currentIsPlatformAdmin } from '@/lib/platform-admin-server';
import { loadPlatformOverview } from '@/lib/platform-stats-server';
import { clinicsCsv, filterClinics, parseClinicQuery, withHealth } from '@/lib/platform-clinics';

export const dynamic = 'force-dynamic';

/**
 * O CSV da lista de clínicas, com os mesmos filtros e a mesma ordem da tela.
 * Quem não é admin recebe 404, como nas páginas do painel.
 */
export async function GET(req: Request) {
  if (!(await currentIsPlatformAdmin())) return new Response(null, { status: 404 });
  const now = new Date();
  const { clinics } = await loadPlatformOverview(now);
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  const rows = filterClinics(withHealth(clinics, now), parseClinicQuery(sp));
  const dia = new Date(now.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
  return new Response(clinicsCsv(rows), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="clinicas-dreamclin-${dia}.csv"`,
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}
