import { describe, expect, it } from 'vitest';
import { z } from './zod';

const erro = (schema: z.ZodType, valor: unknown) => schema.safeParse(valor).error?.issues[0]?.message;

describe('mensagens padrão dos formulários', () => {
  it('saem em português, sem termo técnico', () => {
    expect(erro(z.string(), undefined)).toBe('Campo obrigatório.');
    expect(erro(z.string().min(1), '')).toBe('Campo obrigatório.');
    expect(erro(z.string().min(3), 'a')).toBe('Use pelo menos 3 caracteres.');
    expect(erro(z.string().max(2), 'abc')).toBe('Use no máximo 2 caracteres.');
    expect(erro(z.number().min(0), -1)).toBe('O mínimo é 0.');
    expect(erro(z.number().positive(), 0)).toBe('Use um valor maior que 0.');
    expect(erro(z.number().max(100), 101)).toBe('O máximo é 100.');
    expect(erro(z.array(z.string()).min(1), [])).toBe('Escolha pelo menos um.');
    expect(erro(z.enum(['A', 'B']), 'C')).toBe('Escolha uma das opções.');
    expect(erro(z.coerce.number(), 'abc')).toBe('Valor inválido.');
  });

  it('não passam por cima da mensagem do próprio campo', () => {
    expect(erro(z.string().min(2, 'Informe o nome'), 'a')).toBe('Informe o nome');
    expect(erro(z.union([z.literal(''), z.string().trim().email('E-mail inválido.')]), 'abc')).toBe('E-mail inválido.');
    expect(erro(z.literal(true, { error: 'É preciso concordar.' }), false)).toBe('É preciso concordar.');
    expect(erro(z.string().email('E-mail inválido').optional().or(z.literal('')), 'abc')).toBe('E-mail inválido');
  });

  it('seguem aceitando o que os formulários mandam', () => {
    const s = z.object({ email: z.union([z.literal(''), z.string().trim().email()]).optional().default(''), desconto: z.coerce.number().default(0), livre: z.unknown().optional() });
    expect(s.parse({})).toMatchObject({ email: '', desconto: 0 });
    expect(s.parse({ email: ' a@b.com ', desconto: '12.5', sobra: 1 })).toMatchObject({ email: 'a@b.com', desconto: 12.5 });
    expect(z.coerce.number().finite('Confira').safeParse(Infinity).success).toBe(false);
  });
});
