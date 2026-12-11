import { describe, expect, it } from 'vitest';
import { getTenantClient, tenantScoped } from './client';

// Sem banco: a recusa acontece na extensão, antes de qualquer consulta.
describe('getTenantClient: modelos sem tenantId', () => {
  it('filtra os modelos que têm tenantId', () => {
    expect(tenantScoped('Patient')).toBe(true);
    expect(tenantScoped('Quote')).toBe(true);
    expect(tenantScoped('AppointmentItem')).toBe(true);
  });

  it('deixa passar Tenant e ProfessionalSchedule, como sempre', () => {
    expect(tenantScoped('Tenant')).toBe(false);
    expect(tenantScoped('ProfessionalSchedule')).toBe(false);
  });

  it.each(['QuoteItem', 'Plan', 'RateLimit'])('recusa %s com erro claro', (model) => {
    expect(() => tenantScoped(model)).toThrow(/não tem tenantId/);
  });

  it('a consulta de QuoteItem pelo cliente da clínica falha com a mensagem clara', async () => {
    const db = getTenantClient('tenant_x');
    await expect(db.quoteItem.findMany({ where: { quote: { tenantId: 'tenant_x' } } })).rejects.toThrow(/não tem tenantId/);
    await expect(db.quoteItem.count()).rejects.toThrow(/não tem tenantId/);
    await expect(db.quoteItem.findUnique({ where: { id: 'x' } })).rejects.toThrow(/não tem tenantId/);
  });
});
