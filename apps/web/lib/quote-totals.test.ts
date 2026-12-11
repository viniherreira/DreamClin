import { describe, expect, it } from 'vitest';
import { computeQuoteTotals, quoteDiscountError, readDiscountValue } from './quote-totals';

describe('desconto geral do orçamento', () => {
  it('lê o número simples que a tela manda, sem dividir por 100', () => {
    const fd = new FormData();
    fd.set('discountValue', '10');
    expect(readDiscountValue(fd.get('discountValue'))).toBe(10);
    fd.set('discountValue', '150.5');
    expect(readDiscountValue(fd.get('discountValue'))).toBe(150.5);
    expect(readDiscountValue(null)).toBe(0);
    expect(readDiscountValue('')).toBe(0);
    expect(readDiscountValue('abc')).toBeNull();
    expect(readDiscountValue('Infinity')).toBeNull();
  });

  it('10% de R$ 1.000,00 é R$ 100,00 (antes saía R$ 1,00)', () => {
    const t = computeQuoteTotals([{ unitPrice: 1000, quantity: 1, discountPercent: 0 }], 'PERCENT', 10);
    expect(t.discountAmount).toBe(100);
    expect(t.total).toBe(900);
  });

  it('R$ 150,50 fixo é R$ 150,50', () => {
    const t = computeQuoteTotals([{ unitPrice: 1000, quantity: 1, discountPercent: 0 }], 'FIXED', 150.5);
    expect(t.discountAmount).toBe(150.5);
    expect(t.total).toBe(849.5);
  });

  it('recusa negativo, mais de 100% e fixo acima do subtotal', () => {
    expect(quoteDiscountError('PERCENT', -1, 100)).toMatch(/desconto/);
    expect(quoteDiscountError('PERCENT', Number.NaN, 100)).toMatch(/desconto/);
    expect(quoteDiscountError('PERCENT', 100.01, 100)).toMatch(/100%/);
    expect(quoteDiscountError('FIXED', 100.01, 100)).toMatch(/subtotal/);
    expect(quoteDiscountError('PERCENT', 100, 100)).toBeNull();
    expect(quoteDiscountError('FIXED', 100, 100)).toBeNull();
    expect(quoteDiscountError('FIXED', 0, 0)).toBeNull();
  });
});

describe('totais em centavos', () => {
  it('não acumula erro de ponto flutuante', () => {
    // 0,10 + 0,20 em ponto flutuante dá 0.30000000000000004.
    const t = computeQuoteTotals(
      [
        { unitPrice: 0.1, quantity: 1, discountPercent: 0 },
        { unitPrice: 0.2, quantity: 1, discountPercent: 0 },
      ],
      'PERCENT',
      0,
    );
    expect(t.subtotal).toBe(0.3);
    expect(t.total).toBe(0.3);
  });

  it('desconto do item arredonda o líquido meio centavo para cima', () => {
    // R$ 10,01 com 50%: 5,005 vira 5,01.
    const t = computeQuoteTotals([{ unitPrice: 10.01, quantity: 1, discountPercent: 50 }], 'PERCENT', 0);
    expect(t.lines).toEqual([5.01]);
  });

  it('quantidade multiplica o preço e o total nunca fica negativo', () => {
    const t = computeQuoteTotals([{ unitPrice: 33.33, quantity: 3, discountPercent: 0 }], 'FIXED', 500);
    expect(t.subtotal).toBe(99.99);
    expect(t.discountAmount).toBe(99.99);
    expect(t.total).toBe(0);
  });
});
