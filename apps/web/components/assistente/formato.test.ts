import { describe, expect, it } from 'vitest';
import { blocos, semMarcas, trechos } from './formato';

describe('resposta do assistente em blocos', () => {
  it('separa parágrafos pela linha em branco e mantém as quebras de linha', () => {
    expect(blocos('Olá.\nTudo bem?\n\nSegundo.')).toEqual([
      { tipo: 'paragrafo', texto: 'Olá.\nTudo bem?' },
      { tipo: 'paragrafo', texto: 'Segundo.' },
    ]);
  });

  it('lista com marcadores e numerada, sem misturar uma com a outra', () => {
    expect(blocos('- um\n* dois\n1. três\n2) quatro')).toEqual([
      { tipo: 'lista', ordenada: false, itens: ['um', 'dois'] },
      { tipo: 'lista', ordenada: true, itens: ['três', 'quatro'] },
    ]);
  });

  it('título vira bloco próprio, e o negrito sozinho numa linha continua parágrafo', () => {
    expect(blocos('## Terça\n**Quarta**')).toEqual([
      { tipo: 'titulo', texto: 'Terça' },
      { tipo: 'paragrafo', texto: '**Quarta**' },
    ]);
  });

  it('tabela com separador', () => {
    const t = '| Dia | Livre |\n| --- | :---: |\n| Terça | 08:00 às 12:00 |\n| Quarta | o dia todo |';
    expect(blocos(`Veja:\n\n${t}\n\nFim.`)).toEqual([
      { tipo: 'paragrafo', texto: 'Veja:' },
      {
        tipo: 'tabela',
        cabecalho: ['Dia', 'Livre'],
        linhas: [['Terça', '08:00 às 12:00'], ['Quarta', 'o dia todo']],
      },
      { tipo: 'paragrafo', texto: 'Fim.' },
    ]);
  });

  it('tabela sem separador fica como texto: nada se perde', () => {
    expect(blocos('| a | b |\n| 1 | 2 |')).toEqual([{ tipo: 'paragrafo', texto: '| a | b |\n| 1 | 2 |' }]);
  });

  it('linhas da tabela com mais ou menos células são ajustadas ao cabeçalho', () => {
    const [t] = blocos('| a | b |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |');
    expect(t).toEqual({ tipo: 'tabela', cabecalho: ['a', 'b'], linhas: [['1', ''], ['1', '2']] });
  });

  it('texto vazio não gera bloco', () => {
    expect(blocos('  \n\n ')).toEqual([]);
  });

  it('HTML e links ficam como texto: nunca viram elemento', () => {
    expect(blocos('<img src=x onerror=alert(1)> [clique](https://mau.example)')).toEqual([
      { tipo: 'paragrafo', texto: '<img src=x onerror=alert(1)> [clique](https://mau.example)' },
    ]);
  });
});

describe('negrito dentro da linha', () => {
  it('marca só o que está entre dois asteriscos duplos', () => {
    expect(trechos('Dra. **Ana** às **09:00**.')).toEqual([
      { texto: 'Dra. ', negrito: false },
      { texto: 'Ana', negrito: true },
      { texto: ' às ', negrito: false },
      { texto: '09:00', negrito: true },
      { texto: '.', negrito: false },
    ]);
  });

  it('asterisco solto ou sem fechar fica como está', () => {
    expect(trechos('2 * 3 e **aberto')).toEqual([{ texto: '2 * 3 e **aberto', negrito: false }]);
  });
});

describe('o mesmo texto para leitor de tela', () => {
  it('sem asteriscos, marcadores nem barras da tabela', () => {
    const t = 'Veja:\n\n**Terça**\n- Ana: 08:00\n- Pedro: 09:00\n\n| Dia | Livre |\n| --- | --- |\n| Quarta | o dia todo |';
    expect(semMarcas(t)).toBe('Veja:\nTerça\nAna: 08:00\nPedro: 09:00\nDia: Livre\nQuarta: o dia todo');
  });
});
