import { describe, expect, it } from 'vitest';
import { situacaoOf, summarize, viewClinic, type ClinicRow, type SubscriptionRow } from './platform-stats';

const NOW = new Date('2026-12-02T15:00:00.000Z');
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

function clinic(over: Partial<ClinicRow> = {}): ClinicRow {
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
    everPaid: false,
    ...over,
  };
}

describe('situacaoOf', () => {
  it('em dia é pagante', () => {
    expect(situacaoOf(sub(), NOW).situacao).toBe('pagante');
  });

  it('venceu e está na tolerância: fatura em aberto', () => {
    expect(situacaoOf(sub({ currentPeriodEnd: dias(-2) }), NOW).situacao).toBe('em_aberto');
  });

  it('passou da tolerância: suspensa', () => {
    expect(situacaoOf(sub({ currentPeriodEnd: dias(-30) }), NOW).situacao).toBe('suspensa');
  });

  it('teste em curso, com os dias que faltam', () => {
    const r = situacaoOf(sub({ status: 'TRIALING', trialEndsAt: dias(3), asaasSubscriptionId: null }), NOW);
    expect(r).toEqual({ situacao: 'teste', daysLeft: 3 });
  });

  it('teste acabou sem assinar, mesmo com o status ainda TRIALING', () => {
    const r = situacaoOf(sub({ status: 'TRIALING', trialEndsAt: dias(-1), asaasSubscriptionId: null }), NOW);
    expect(r.situacao).toBe('teste_encerrado');
  });

  it('cortesia vale antes de qualquer data', () => {
    expect(situacaoOf(sub({ complimentary: true, currentPeriodEnd: dias(-90) }), NOW).situacao).toBe('cortesia');
  });

  it('cancelada', () => {
    expect(situacaoOf(sub({ status: 'CANCELLED', cancelledAt: dias(-1) }), NOW).situacao).toBe('cancelada');
  });

  it('sem linha de assinatura', () => {
    expect(situacaoOf(null, NOW).situacao).toBe('sem_plano');
  });
});

describe('viewClinic', () => {
  it('sem valor enviado ao Asaas, usa o preço de tabela do produto', () => {
    expect(viewClinic(clinic(), NOW).monthlyCents).toBe(23900);
    const completo = clinic({ subscription: sub({ crmEnabled: true }) });
    expect(viewClinic(completo, NOW).monthlyCents).toBe(35900);
    const soCrm = clinic({ subscription: sub({ clinicEnabled: false, crmEnabled: true }) });
    expect(viewClinic(soCrm, NOW)).toMatchObject({ product: 'CRM', monthlyCents: 21900 });
  });

  it('com valor enviado ao Asaas, usa ele (inclui usuários extras do CRM)', () => {
    // O valor mandado ao Asaas é o do período inteiro: por mês, divide pelo prazo.
    expect(viewClinic(clinic({ subscription: sub({ billedValueCents: 119400 }) }), NOW).monthlyCents).toBe(39800);
    expect(viewClinic(clinic({ subscription: sub({ billedValueCents: 405600, termMonths: 12 }) }), NOW).monthlyCents).toBe(33800);
  });

  it('cortesia não tem mensalidade nem conta como pagante', () => {
    const v = viewClinic(clinic({ subscription: sub({ complimentary: true }) }), NOW);
    expect(v).toMatchObject({ monthlyCents: null, paying: false });
  });
});

describe('summarize', () => {
  const clinicas = [
    clinic({ id: 'a', createdAt: dias(-5), lastActivityAt: dias(-1) }),
    clinic({ id: 'b', subscription: sub({ currentPeriodEnd: dias(-2), crmEnabled: true }) }),
    clinic({ id: 'c', subscription: sub({ status: 'TRIALING', trialEndsAt: dias(6), asaasSubscriptionId: null }) }),
    clinic({ id: 'd', subscription: sub({ status: 'TRIALING', trialEndsAt: dias(2), asaasSubscriptionId: null }) }),
    clinic({ id: 'e', subscription: sub({ status: 'TRIALING', trialEndsAt: dias(12), asaasSubscriptionId: null }) }),
    clinic({ id: 'f', subscription: sub({ complimentary: true }), lastActivityAt: dias(-20) }),
    clinic({ id: 'g', subscription: null }),
  ].map((c) => viewClinic(c, NOW));
  const s = summarize(clinicas, NOW);

  it('conta por situação', () => {
    expect(s.total).toBe(7);
    expect(s.bySituacao).toMatchObject({ pagante: 1, em_aberto: 1, teste: 3, cortesia: 1, sem_plano: 1 });
  });

  it('receita recorrente soma pagantes e fatura em aberto', () => {
    expect(s.mrrCents).toBe(23900 + 35900);
    expect(s.mrrByProduct.AGENDA).toEqual({ clinics: 1, cents: 23900 });
    expect(s.mrrByProduct.COMPLETO).toEqual({ clinics: 1, cents: 35900 });
    expect(s.mrrByTier.PROFISSIONAL).toEqual({ clinics: 2, cents: 59800 });
  });

  it('testes acabando em 7 dias, do mais urgente', () => {
    expect(s.trialsEndingSoon.map((c) => c.id)).toEqual(['d', 'c']);
  });

  it('novas em 30 dias e ativas em 7 dias', () => {
    expect(s.new30d).toBe(1);
    expect(s.active7d).toBe(1);
  });

  it('clínicas criadas por mês, com os meses vazios', () => {
    expect(s.createdByMonth).toHaveLength(6);
    expect(s.createdByMonth.map((m) => m.month)).toEqual(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
    expect(s.createdByMonth.map((m) => m.count)).toEqual([0, 6, 0, 0, 1, 0]);
    expect(s.createdByMonth[1]?.label).toBe('ago/26');
  });
});

describe('ativação e risco', () => {
  const clinicas = [
    // pagante ativa, com tudo
    clinic({ id: 'a', professionals: 2, hasAppointment: true, whatsappConnected: true, everPaid: true, lastActivityAt: dias(-1) }),
    // pagante sumida há 20 dias: risco
    clinic({ id: 'b', professionals: 1, hasAppointment: true, lastActivityAt: dias(-20) }),
    // teste acabou sem assinar
    clinic({ id: 'c', professionals: 1, subscription: sub({ status: 'TRIALING', trialEndsAt: dias(-3), asaasSubscriptionId: null }) }),
    // teste acabou e assinou
    clinic({ id: 'd', subscription: sub({ trialEndsAt: dias(-10) }), lastActivityAt: dias(-2) }),
    // em teste e nunca usou: risco
    clinic({ id: 'e', subscription: sub({ status: 'TRIALING', trialEndsAt: dias(10), asaasSubscriptionId: null }) }),
    // cortesia não conta no teste nem no risco
    clinic({ id: 'f', subscription: sub({ complimentary: true, trialEndsAt: dias(-30) }) }),
  ].map((c) => viewClinic(c, NOW));
  const s = summarize(clinicas, NOW);

  it('conta cada passo do funil', () => {
    expect(s.activation).toMatchObject({ created: 6, withProfessional: 3, withAppointment: 2, withWhatsapp: 1 });
  });

  it('conversão do teste ignora a cortesia', () => {
    expect(s.activation).toMatchObject({ trialsEnded: 2, trialsConverted: 1 });
  });

  it('em risco: pagantes e testes sem uso há 14 dias, quem nunca usou primeiro', () => {
    expect(s.atRisk.map((c) => c.id)).toEqual(['e', 'b']);
  });
});
