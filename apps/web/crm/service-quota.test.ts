import { describe, expect, it } from 'vitest';
import { FREE_SERVICE_PER_MONTH, formatUsageCost, serviceMonth, serviceQuota, summarizeService, type UsagePoint } from './service-quota';

const p = (type: string, volume: number, extra: Partial<UsagePoint> = {}): UsagePoint => ({ category: 'SERVICE', type, volume, cost: 0, phone: null, ...extra });

describe('mensagens de atendimento grátis do mês', () => {
  it('soma os dias: grátis, cobradas e as da janela do anúncio', () => {
    const u = summarizeService(
      [
        p('FREE_CUSTOMER_SERVICE', 300),
        p('FREE_CUSTOMER_SERVICE', 442),
        p('FREE_ENTRY_POINT', 120),
        p('REGULAR', 30, { cost: 1.2 }),
        p('REGULAR', 7, { cost: 0.284 }),
      ],
      '+55 11 98765-4321',
      'BRL',
    );
    expect(u).toEqual({ free: 742, paid: 37, paidCost: 1.48, adFree: 120, currency: 'BRL' });
  });

  it('modelo de marketing e de utilidade não entra na conta', () => {
    const u = summarizeService([p('REGULAR', 500, { category: 'MARKETING', cost: 175 }), p('REGULAR', 80, { category: 'UTILITY', cost: 3 }), p('FREE_CUSTOMER_SERVICE', 10)], null);
    expect(u).toMatchObject({ free: 10, paid: 0, paidCost: 0 });
  });

  it('conta com dois números: ficam só as mensagens do número da clínica', () => {
    const pontos = [p('FREE_CUSTOMER_SERVICE', 200, { phone: '5511987654321' }), p('FREE_CUSTOMER_SERVICE', 900, { phone: '5511911112222' })];
    expect(summarizeService(pontos, '+55 11 98765-4321').free).toBe(200);
    // Sem saber o número da clínica, ou sem a Meta dizer de quem é, vale tudo.
    expect(summarizeService(pontos, null).free).toBe(1100);
    expect(summarizeService([p('FREE_CUSTOMER_SERVICE', 200), p('FREE_CUSTOMER_SERVICE', 50)], '+55 11 98765-4321').free).toBe(250);
  });

  it('nada enviado no mês: zero', () => {
    expect(summarizeService([], '5511987654321')).toEqual({ free: 0, paid: 0, paidCost: 0, adFree: 0, currency: null });
  });

  it('nível: tranquilo, perto do fim e acabou', () => {
    expect(serviceQuota({ free: 742, paid: 0 })).toEqual({ used: 742, limit: FREE_SERVICE_PER_MONTH, left: 258, percent: 74, level: 'ok' });
    expect(serviceQuota({ free: 799, paid: 0 }).level).toBe('ok');
    expect(serviceQuota({ free: 800, paid: 0 })).toMatchObject({ left: 200, level: 'near' });
    expect(serviceQuota({ free: 1000, paid: 0 })).toMatchObject({ used: 1000, left: 0, percent: 100, level: 'over' });
  });

  it('a Meta já cobrou: acabou, mesmo se a soma das grátis ainda estiver atrasada', () => {
    expect(serviceQuota({ free: 990, paid: 3 })).toEqual({ used: 1000, limit: 1000, left: 0, percent: 100, level: 'over' });
  });

  it('o mês vai do dia 1º em Brasília até agora e volta no dia 1º seguinte', () => {
    // 1º/12 à 01:00 UTC ainda é 30/11 às 22:00 em Brasília.
    const novembro = serviceMonth(new Date('2026-12-01T01:00:00Z'));
    expect(novembro.key).toBe('2026-11');
    expect(novembro.start.toISOString()).toBe('2026-11-01T03:00:00.000Z');
    expect(novembro.resetsOn).toBe('2026-12-01');
    const dezembro = serviceMonth(new Date('2026-12-08T15:00:00Z'));
    expect(dezembro.start.toISOString()).toBe('2026-12-01T03:00:00.000Z');
    expect(dezembro.end.toISOString()).toBe('2026-12-08T15:00:00.000Z');
    expect(dezembro.resetsOn).toBe('2027-01-01');
  });

  it('custo na moeda da conta, ou nada quando a Meta não diz a moeda', () => {
    expect(formatUsageCost(1.48, 'BRL')?.replace(/\s/g, ' ')).toBe('R$ 1,48');
    expect(formatUsageCost(1.48, null)).toBeNull();
    expect(formatUsageCost(1.48, 'XX')).toBeNull();
  });
});
