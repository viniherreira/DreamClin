import { describe, expect, it } from 'vitest';
import { viewClinic, type ClinicRow, type SubscriptionRow } from './platform-stats';
import { healthOf } from './platform-health';
import { celulaCsv, clinicsCsv, filterClinics, paginate, parseClinicQuery, queryString, QUERY_PADRAO, withHealth } from './platform-clinics';
import { buildRevenue, inicioDosMeses, ultimosMeses } from './platform-revenue';

const NOW = new Date('2026-12-18T15:00:00.000Z');
const dias = (n: number) => new Date(NOW.getTime() + n * 86_400_000);

const PLAN = {
  name: 'Profissional',
  monthlyPriceCents: 23900,
  crmPackagePriceCents: 12000,
  crmOnlyPriceCents: 21900,
  crmIncludedSeats: 3,
  crmSeatPriceCents: 3900,
};

function sub(over: Partial<SubscriptionRow> = {}): SubscriptionRow {
  return {
    tier: 'PROFISSIONAL',
    status: 'ACTIVE',
    trialEndsAt: null,
    currentPeriodEnd: dias(20),
    graceEndsAt: null,
    cancelledAt: null,
    complimentary: false,
    asaasSubscriptionId: 'sub_1',
    clinicEnabled: true,
    crmEnabled: false,
    billedValueCents: null,
    termMonths: 3,
    plan: PLAN,
    ...over,
  };
}

function row(over: Partial<ClinicRow> = {}): ClinicRow {
  return {
    id: 'c1',
    name: 'Clínica',
    city: null,
    state: null,
    createdAt: dias(-100),
    subscription: sub(),
    activeUsers: 1,
    patients: 0,
    appointments30d: 0,
    leads: 0,
    whatsappConnected: false,
    lastActivityAt: null,
    professionals: 0,
    hasAppointment: false,
    everPaid: true,
    ...over,
  };
}

const view = (over: Partial<ClinicRow> = {}) => viewClinic(row(over), NOW);

describe('healthOf', () => {
  it('clínica que usa tudo e paga fica saudável com 100', () => {
    const h = healthOf(view({ lastActivityAt: dias(-1), appointments30d: 60, professionals: 2, whatsappConnected: true }), NOW);
    expect(h).toEqual({ score: 100, saude: 'saudavel', motivos: [] });
  });

  it('pagante que nunca usou fica em risco, e o motivo mais grave vem primeiro', () => {
    const h = healthOf(view(), NOW);
    expect(h.score).toBe(20);
    expect(h.saude).toBe('risco');
    expect(h.motivos[0]).toBe('Nunca usou o sistema');
  });

  it('cancelada fica fora da base, sem nota', () => {
    const h = healthOf(view({ subscription: sub({ status: 'CANCELLED', cancelledAt: dias(-40), currentPeriodEnd: dias(-10) }) }), NOW);
    expect(h).toEqual({ score: null, saude: 'fora', motivos: [] });
  });

  it('teste ativo, usado ontem e com consultas, fica em atenção', () => {
    const h = healthOf(
      view({
        subscription: sub({ status: 'TRIALING', trialEndsAt: dias(5), asaasSubscriptionId: null, currentPeriodEnd: dias(5) }),
        lastActivityAt: dias(-1),
        appointments30d: 12,
        professionals: 1,
      }),
      NOW,
    );
    // 35 de uso + 10 de volume + 10 de profissional + 12 de teste
    expect(h.score).toBe(67);
    expect(h.saude).toBe('atencao');
    expect(h.motivos).toContain('WhatsApp não conectado');
  });
});

describe('lista de clínicas', () => {
  const lista = withHealth(
    [
      view({ id: 'a', name: 'Ótica Ávila', city: 'São Paulo', createdAt: dias(-3), appointments30d: 5 }),
      view({ id: 'b', name: 'Clínica Bem Estar', city: 'Recife', createdAt: dias(-50), appointments30d: 40 }),
      view({ id: 'c', name: 'Centro Odonto', city: 'Curitiba', createdAt: dias(-10), subscription: null }),
    ],
    NOW,
  );

  it('lê a URL e ignora valores fora da lista', () => {
    expect(parseClinicQuery({ situacao: 'xpto', ordem: 'drop table', pagina: '-3', q: '  bem ' })).toEqual({ ...QUERY_PADRAO, q: 'bem' });
    expect(parseClinicQuery({ situacao: 'sem_plano', ordem: 'nome', dir: 'asc', pagina: '2' })).toMatchObject({
      situacao: 'sem_plano',
      ordem: 'nome',
      dir: 'asc',
      pagina: 2,
    });
  });

  it('busca sem acento acha o nome com acento, e pela cidade', () => {
    expect(filterClinics(lista, { ...QUERY_PADRAO, q: 'otica' }).map((c) => c.id)).toEqual(['a']);
    expect(filterClinics(lista, { ...QUERY_PADRAO, q: 'recife' }).map((c) => c.id)).toEqual(['b']);
  });

  it('ordena pela coluna pedida, nos dois sentidos', () => {
    expect(filterClinics(lista, QUERY_PADRAO).map((c) => c.id)).toEqual(['a', 'c', 'b']);
    expect(filterClinics(lista, { ...QUERY_PADRAO, ordem: 'consultas', dir: 'desc' }).map((c) => c.id)).toEqual(['b', 'a', 'c']);
    expect(filterClinics(lista, { ...QUERY_PADRAO, ordem: 'nome', dir: 'asc' }).map((c) => c.id)).toEqual(['c', 'b', 'a']);
  });

  it('filtra pela situação', () => {
    expect(filterClinics(lista, { ...QUERY_PADRAO, situacao: 'sem_plano' }).map((c) => c.id)).toEqual(['c']);
  });

  it('pagina e segura a página dentro do total', () => {
    const p = paginate([1, 2, 3, 4, 5], 9, 2);
    expect(p).toEqual({ rows: [5], pagina: 3, paginas: 3, total: 5 });
  });

  it('a URL leva só o que muda do padrão, e mudar filtro volta para a página 1', () => {
    const q = { ...QUERY_PADRAO, pagina: 4, situacao: 'teste' as const };
    expect(queryString(q, { produto: 'CRM' })).toBe('?situacao=teste&produto=CRM');
    expect(queryString(q, { pagina: 5 })).toBe('?situacao=teste&pagina=5');
  });

  it('CSV não deixa nome virar fórmula na planilha', () => {
    expect(celulaCsv('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(celulaCsv('Clínica; Centro')).toBe('"Clínica; Centro"');
    expect(celulaCsv(-5)).toBe('-5');
    const csv = clinicsCsv(lista);
    expect(csv.startsWith('\uFEFFID;Clínica;')).toBe(true);
    expect(csv.trim().split('\r\n')).toHaveLength(4);
  });
});

describe('receita mês a mês', () => {
  it('os meses e o início do primeiro seguem Brasília', () => {
    const virada = new Date('2027-01-01T02:00:00.000Z'); // ainda 31/12 em Brasília
    expect(ultimosMeses(2, virada).map((m) => m.month)).toEqual(['2026-11', '2026-12']);
    expect(inicioDosMeses(2, virada).toISOString()).toBe('2026-11-01T03:00:00.000Z');
  });

  it('soma por mês e calcula o cancelamento sobre a base', () => {
    const r = buildRevenue(
      {
        recebido: [
          { mes: '2026-12', cents: 70000, n: 2 },
          { mes: '2025-01', cents: 999, n: 1 },
        ],
        novas: [{ mes: '2026-11', n: 3 }],
        canceladas: [{ mes: '2026-12', n: 1 }],
        canceladas30d: 1,
      },
      [view({ createdAt: dias(-2) }), view({ createdAt: dias(-3), everPaid: false, subscription: sub({ asaasSubscriptionId: null, status: 'TRIALING', trialEndsAt: dias(4), currentPeriodEnd: dias(4) }) })],
      9,
      3,
      NOW,
    );
    expect(r.meses.map((m) => m.month)).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(r.recebidoTotalCents).toBe(70000);
    expect(r.meses[2]).toMatchObject({ faturas: 2, canceladas: 1, criadas: 2, convertidas: 1 });
    expect(r.novasTotal).toBe(3);
    expect(r.taxaCancelamento30d).toBeCloseTo(0.1);
  });
});
