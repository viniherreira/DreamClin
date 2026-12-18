import { describe, expect, it } from 'vitest';
import { fileAmount, fileLine, filePartCount, guessOccupation, healthReceiptFile, isMonth, lastIssueDay, monthRange, plainText, splitReceipts, type ReceiptInput } from './health-receipt';

const CPF_ANA = '52998224725';
const CPF_MAE = '11144477735';
const CPF_PROF = '39053344705';

const base: ReceiptInput = {
  id: 't1',
  code: 1,
  groupId: null,
  paidOn: '2026-11-05',
  cents: 25000,
  reversed: false,
  professionalId: 'dra',
  patient: { id: 'ana', name: 'Ana', cpf: '529.982.247-25' },
  payer: null,
  company: null,
  wallet: null,
  insurance: false,
  visitOn: '2026-11-04',
};
const com = (x: Partial<ReceiptInput>): ReceiptInput => ({ ...base, ...x });

describe('Receita Saúde: o que entra e o que fica de fora', () => {
  it('entra só o recebido, com CPF válido, do profissional escolhido', () => {
    const { lines, left } = splitReceipts(
      [
        com({}),
        com({ id: 'outro', professionalId: 'dr-outro' }),
        com({ id: 'estorno', reversed: true }),
        com({ id: 'semprof', professionalId: null }),
        com({ id: 'semcpf', patient: { id: 'b', name: 'Bia', cpf: null } }),
        com({ id: 'cpfruim', patient: { id: 'c', name: 'Caio', cpf: '11111111111' } }),
        com({ id: 'convenio', insurance: true }),
        com({ id: 'empresa', patient: null, company: 'Empresa X' }),
        com({ id: 'carteira', wallet: 'IN', professionalId: null }),
        com({ id: 'saldo', wallet: 'OUT' }),
      ],
      'dra',
      '226',
    );
    expect(lines.map((l) => l.ids)).toEqual([['t1']]);
    expect(Object.fromEntries(left.map((l) => [l.id, l.reason]))).toEqual({
      estorno: 'REVERSED',
      semprof: 'NO_PROFESSIONAL',
      semcpf: 'NO_CPF',
      cpfruim: 'NO_CPF',
      convenio: 'COMPANY',
      empresa: 'COMPANY',
      carteira: 'WALLET_IN',
      saldo: 'WALLET_OUT',
    });
  });

  it('quem paga é o responsável financeiro; sem o CPF dele, fica de fora', () => {
    const ok = splitReceipts([com({ payer: { name: 'Mãe', cpf: CPF_MAE } })], 'dra', '226').lines[0];
    expect([ok.payer.cpf, ok.patient.cpf]).toEqual([CPF_MAE, CPF_ANA]);
    expect(splitReceipts([com({ payer: { name: 'Pai', cpf: null } })], 'dra', '226').left[0].reason).toBe('PAYER_NO_CPF');
  });

  it('PIX e cartão do mesmo recebimento viram um recibo; pagamentos separados, um para cada', () => {
    const r = splitReceipts([com({ id: 'a', groupId: 'g', cents: 10000 }), com({ id: 'b', groupId: 'g', cents: 5050 }), com({ id: 'c', cents: 1 }), com({ id: 'd', cents: 1 })], 'dra', '226');
    expect(r.lines.map((l) => l.cents).sort((a, b) => a - b)).toEqual([1, 1, 15050]);
  });
});

describe('Receita Saúde: o arquivo', () => {
  it('a linha sai igual ao exemplo do manual 2.1 da Receita Federal', () => {
    const linha = fileLine(
      { ids: [], paidOn: '2025-07-31', cents: 25000, patient: { name: '', cpf: '12345678900' }, payer: { name: '', cpf: '12345678900' }, description: 'Sessão de fisioterapia realizada em 31/07/25' },
      { cpf: '98765432100', occupation: '231', registry: 'BR123-F' },
    );
    expect(linha).toBe('31/07/2025;R01.001.001;231;250,00;;Sessao de fisioterapia realizada em 31/07/25;PF;12345678900;12345678900;;;;;S;98765432100;BR123-F');
    expect(linha.split(';')).toHaveLength(16);
  });

  it('valor, texto e descrição', () => {
    expect([fileAmount(1), fileAmount(123456789), fileAmount(9990)]).toEqual(['0,01', '1234567,89', '99,90']);
    expect(plainText('Ação; "boa"\nlinha', 255)).toBe('Acao boa linha');
    expect(plainText('x'.repeat(400), 255)).toHaveLength(255);
    const { lines } = splitReceipts([com({})], 'dra', '226');
    expect(lines[0].description).toBe('Atendimento odontologico em 04/11/2026');
  });

  it('sem cabeçalho, quebra do Windows e até 1000 linhas por parte', () => {
    const { lines } = splitReceipts(Array.from({ length: 1001 }, (_, i) => com({ id: `t${i}` })), 'dra', '226');
    const prof = { cpf: CPF_PROF, occupation: '226', registry: null };
    expect(filePartCount(lines.length)).toBe(2);
    expect(healthReceiptFile(lines, prof, 1).split('\r\n').filter(Boolean)).toHaveLength(1000);
    expect(healthReceiptFile(lines, prof, 2)).toBe(`05/11/2026;R01.001.001;226;250,00;;Atendimento odontologico em 04/11/2026;PF;${CPF_ANA};${CPF_ANA};;;;;S;${CPF_PROF};\r\n`);
  });

  it('prazo, mês e ocupação sugerida', () => {
    expect([lastIssueDay(2025), lastIssueDay(2027)]).toEqual(['2026-02-28', '2028-02-29']);
    expect([isMonth('2026-11'), isMonth('2026-13'), isMonth('x')]).toEqual([true, false, false]);
    expect(monthRange('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect([guessOccupation('cro'), guessOccupation('CRM'), guessOccupation('CRBM'), guessOccupation(null)]).toEqual(['226', '225', null, null]);
  });
});
