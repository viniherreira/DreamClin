import { describe, expect, it } from 'vitest';
import { contraindicationAlerts, evolutionFromMap, lotBlocked, lotLastDay, lotState, parseQuantity, productAlerts, quantityText, readContraindications, regionAt, usageByLot, VIEW_KEYS, type LotInfo, type MapPoint } from './aesthetic';
import { figureOf, mirrorPath } from './aesthetic-figures';

const HOJE = '2026-12-16';
const lote = (p: Partial<LotInfo> = {}): LotInfo => ({ expiresOn: '2027-12-31', openedOn: null, discarded: false, received: 10_000, used: 0, ...p });
const ponto = (p: Partial<MapPoint> = {}): MapPoint => ({ view: 'FACE_FRONT', shape: 'POINT', x: 500, y: 225, radius: null, region: 'Testa', productName: 'Toxina X', lotId: 'l1', lotNumber: 'A1', quantity: 250, unit: 'U', plane: null, technique: null, note: null, ...p });

describe('validade do lote', () => {
  it('vale até o fim do dia da embalagem', () => {
    expect(lotBlocked(lote({ expiresOn: HOJE }), 30, HOJE)).toBeNull();
    expect(lotBlocked(lote({ expiresOn: '2026-12-15' }), 30, HOJE)).toBe('venceu em 15/12/2026');
  });

  it('depois de aberto vale o prazo do produto, sem passar da embalagem', () => {
    expect(lotLastDay(lote({ openedOn: '2026-12-01' }), 30)).toBe('2026-12-31');
    expect(lotLastDay(lote({ openedOn: '2026-12-01', expiresOn: '2026-12-20' }), 30)).toBe('2026-12-20');
    expect(lotLastDay(lote({ openedOn: '2026-12-01' }), null)).toBe('2027-12-31');
    expect(lotBlocked(lote({ openedOn: '2026-11-01' }), 30, HOJE)).toContain('depois de aberto em 01/12/2026');
  });

  it('descartado e sem saldo não podem ser aplicados', () => {
    expect(lotState(lote({ discarded: true }), 30, HOJE)).toBe('DISCARDED');
    expect(lotState(lote({ used: 10_000 }), 30, HOJE)).toBe('EMPTY');
    expect(lotBlocked(lote({ discarded: true }), 30, HOJE)).toBe('foi descartado');
  });

  it('avisa 30 dias antes, o vencido com saldo e o saldo baixo', () => {
    const p = (lots: LotInfo[], lowBalance: number | null = null) => productAlerts({ openDays: 30, lowBalance, unit: 'U', lots: lots.map((l, i) => ({ ...l, number: `N${i}` })) }, HOJE).map((a) => a.text);
    expect(p([lote({ expiresOn: '2027-01-15' })])).toEqual(['Lote N0 vence em 30 dias (15/01/2027) e tem 100 U.']);
    expect(p([lote({ expiresOn: '2027-01-16' })])).toEqual([]);
    expect(p([lote({ expiresOn: '2026-12-01', used: 4000 })])[0]).toContain('ainda tem 60 U');
    expect(p([lote({ expiresOn: '2026-12-01', used: 10_000 })])).toEqual([]);
    // Saldo de lote vencido não conta como disponível.
    expect(p([lote({ expiresOn: '2026-12-01' })], 5000)).toContain('Sem saldo para aplicar.');
    expect(p([lote({ used: 6000 })], 5000)).toEqual(['Saldo baixo: 40 U.']);
  });
});

describe('quantidade', () => {
  it('lê com vírgula ou ponto e recusa o que não é quantidade', () => {
    expect(parseQuantity('2,5')).toBe(250);
    expect(parseQuantity('1.250,75')).toBe(125_075);
    expect(parseQuantity('0.1')).toBe(10);
    expect(parseQuantity(100)).toBe(10_000);
    for (const v of ['', '0', '-1', 'abc', '1,234', null, undefined, Infinity]) expect(parseQuantity(v)).toBeNull();
  });

  it('soma por lote sem erro de vírgula', () => {
    const tres = usageByLot([ponto({ quantity: 10 }), ponto({ quantity: 20 }), ponto({ lotId: 'l2', lotNumber: 'B', quantity: 100 })]);
    expect(tres.map((u) => [u.lotId, u.quantity, u.points])).toEqual([['l1', 30, 2], ['l2', 100, 1]]);
    expect(quantityText(200, 'fio')).toBe('2 fios');
    expect(quantityText(100, 'seringa')).toBe('1 seringa');
  });
});

describe('contraindicações', () => {
  it('a marcada vira alerta, com a observação quando houver', () => {
    expect(contraindicationAlerts({ herpes: '', alergia: 'lidocaína', inventada: 'x' })).toEqual([
      { key: 'herpes', text: 'Herpes de repetição' },
      { key: 'alergia', text: 'Alergias: lidocaína' },
    ]);
    expect(readContraindications(null)).toEqual({});
    expect(readContraindications(['a'])).toEqual({});
  });
});

describe('mapa', () => {
  it('de frente, a esquerda do desenho é a direita do paciente; de costas, não', () => {
    expect(regionAt('FACE_FRONT', 260, 400)).toBe('Pés de galinha (lado direito)');
    expect(regionAt('FACE_FRONT', 740, 400)).toBe('Pés de galinha (lado esquerdo)');
    expect(regionAt('FACE_FRONT', 500, 340)).toBe('Glabela');
    expect(regionAt('BODY_BACK', 435, 490)).toBe('Glúteo (lado esquerdo)');
    expect(regionAt('BODY_FRONT', 415, 600)).toBe('Coxa (lado direito)');
  });

  it('o perfil esquerdo é o espelho do direito', () => {
    expect(regionAt('FACE_RIGHT', 510, 640)).toBe('Masseter (lado direito)');
    expect(regionAt('FACE_LEFT', 490, 640)).toBe('Masseter (lado esquerdo)');
  });

  it('a evolução traz produto, lote e o total por região', () => {
    const texto = evolutionFromMap('Toxina', [ponto(), ponto(), ponto({ region: 'Glabela', quantity: 1000 })], 'Sem intercorrências.');
    expect(texto).toBe('Mapa de aplicação: Toxina.\nToxina X, lote A1: 15 U no total. Testa: 5 U; Glabela: 10 U.\nSem intercorrências.');
  });
});

describe('desenhos', () => {
  it('espelhar duas vezes volta ao mesmo traço', () => {
    expect(mirrorPath('M10 20 L30 40', 400)).toBe('M390 20 L370 40');
    const d = figureOf('FACE_RIGHT').paths[0].d;
    expect(mirrorPath(mirrorPath(d, 400), 400)).toBe(d);
  });

  it('todo traço fica dentro da folha e tem pares completos de x e y', () => {
    for (const v of VIEW_KEYS) {
      const f = figureOf(v);
      for (const p of f.paths) {
        const n = (p.d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
        expect(n.length % 2).toBe(0);
        n.forEach((c, i) => expect(c >= 0 && c <= (i % 2 ? f.height : f.width)).toBe(true));
      }
    }
  });
});
