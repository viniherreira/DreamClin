import { describe, expect, it } from 'vitest';
import { flowConfig } from './config';
import { wallDate } from './dates';
import { sign, verify } from './signature';

const now = 1_900_000_000_000;
const t = now / 1000;
const body = '{"a":"ç"}';

describe('assinatura do Flow', () => {
  it('aceita a assinatura certa', () => {
    expect(verify('s', sign('s', t, body), body, now)).toBe(true);
  });

  it('recusa corpo trocado, segredo errado, hora velha e cabeçalho torto', () => {
    expect(verify('s', sign('s', t, body), `${body} `, now)).toBe(false);
    expect(verify('outro', sign('s', t, body), body, now)).toBe(false);
    expect(verify('s', sign('s', t - 360, body), body, now)).toBe(false);
    for (const header of [null, '', 't=1', `t=${t},v1=zz`]) expect(verify('s', header, body, now)).toBe(false);
  });
});

describe('datas de parede', () => {
  it('14:00 é 14:00Z, qualquer que seja o fuso do servidor', () => {
    expect(wallDate('2026-12-02', '14:00')?.toISOString()).toBe('2026-12-02T14:00:00.000Z');
    expect(wallDate('2026-12-02')?.toISOString()).toBe('2026-12-02T00:00:00.000Z');
  });

  it('recusa data e hora que não existem', () => {
    expect(wallDate('2026-02-30')).toBeNull();
    expect(wallDate('2026-12-02', '25:00')).toBeNull();
    expect(wallDate('2/12/2026')).toBeNull();
  });
});

describe('configuração', () => {
  const full = { FLOW_URL: 'https://flow.example/', FLOW_CONNECTOR_KEY: 'k', FLOW_SIGNING_SECRET: 's' };

  it('só existe com as três variáveis', () => {
    expect(flowConfig(full)?.url).toBe('https://flow.example');
    for (const key of Object.keys(full)) expect(flowConfig({ ...full, [key]: '' })).toBeNull();
  });
});
