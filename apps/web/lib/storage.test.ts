import { describe, expect, it } from 'vitest';
import { isPatientUploadPath, safeStoragePath } from './storage';

const T = 'cmtenant123';
const P = 'cmpaciente456';
const UUID = '3f2b8c1e-9d4a-4e6b-8f1a-2c3d4e5f6a7b';

describe('safeStoragePath', () => {
  it.each([
    `${T}/${P}/${UUID}-raio_x.png`,
    `${T}/_clinica/logo-${UUID}.png`,
    `${T}/crm/conv1/${UUID}/foto do paciente.jpg`,
    `${T}/fotos/${P}-1733870000000.webp`,
  ])('aceita %s', (p) => expect(safeStoragePath(p)).toBe(true));

  it.each([
    ['vazio', ''],
    ['barra no começo', `/${T}/a.png`],
    ['..', `${T}/../outra/a.png`],
    ['.', `${T}/./a.png`],
    ['pedaço vazio', `${T}//a.png`],
    ['%2e%2e', `${T}/${P}/%2e%2e/%2e%2e/outra/a.png`],
    ['% qualquer', `${T}/${P}/${UUID}-a%20b.png`],
    ['contrabarra', `${T}\\..\\outra\\a.png`],
    ['interrogação', `${T}/a.png?x=1`],
    ['cerquilha', `${T}/a.png#x`],
    ['caractere de controle', `${T}/a\u0000.png`],
  ])('recusa %s', (_n, p) => expect(safeStoragePath(p)).toBe(false));

  it('recusa o que não é texto', () => {
    expect(safeStoragePath(undefined)).toBe(false);
    expect(safeStoragePath(null)).toBe(false);
    expect(safeStoragePath(42)).toBe(false);
  });
});

describe('isPatientUploadPath', () => {
  it('aceita o caminho que o passo 1 entrega', () => {
    expect(isPatientUploadPath(`${T}/${P}/${UUID}-raio_x.png`, T, P)).toBe(true);
    expect(isPatientUploadPath(`${T}/${P}/${UUID}-exame.final-v2.pdf`, T, P)).toBe(true);
  });

  it.each([
    ['outra clínica', `outra/${P}/${UUID}-a.png`],
    ['outro paciente', `${T}/outro/${UUID}-a.png`],
    ['sem uuid', `${T}/${P}/a.png`],
    ['subpasta', `${T}/${P}/${UUID}-a/b.png`],
    ['%2e%2e', `${T}/${P}/%2e%2e%2f%2e%2e%2foutra%2fa.png`],
    ['..', `${T}/${P}/../${P}/${UUID}-a.png`],
    ['nome com espaço', `${T}/${P}/${UUID}-a b.png`],
    ['nome longo demais', `${T}/${P}/${UUID}-${'a'.repeat(81)}`],
    ['nome vazio', `${T}/${P}/${UUID}-`],
  ])('recusa %s', (_n, p) => expect(isPatientUploadPath(p, T, P)).toBe(false));

  it('não deixa um id com caractere especial virar curinga', () => {
    expect(isPatientUploadPath(`aXb/${P}/${UUID}-a.png`, 'a.b', P)).toBe(false);
  });
});
