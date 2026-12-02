/**
 * A resposta do modelo vem em Markdown simples. Aqui ela vira blocos de dados, e a tela monta os
 * elementos: o texto do modelo nunca vira HTML, e links e imagens ficam como texto.
 */
export type Bloco =
  | { tipo: 'paragrafo'; texto: string }
  | { tipo: 'titulo'; texto: string }
  | { tipo: 'lista'; ordenada: boolean; itens: string[] }
  | { tipo: 'tabela'; cabecalho: string[]; linhas: string[][] };

export interface Trecho {
  texto: string;
  negrito: boolean;
}

const TITULO = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/;
const MARCADOR = /^\s*[-*•]\s+(.*)$/;
const NUMERO = /^\s*\d+[.)]\s+(.*)$/;
const SEPARADOR = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

const ehLinhaDeTabela = (linha: string) => {
  const t = linha.trim();
  return t.length > 1 && t.startsWith('|') && t.endsWith('|');
};
const celulas = (linha: string) =>
  linha
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

export function blocos(texto: string): Bloco[] {
  const linhas = texto.replace(/\r\n?/g, '\n').split('\n');
  const out: Bloco[] = [];
  let paragrafo: string[] = [];
  const fecharParagrafo = () => {
    const t = paragrafo.join('\n').trim();
    if (t) out.push({ tipo: 'paragrafo', texto: t });
    paragrafo = [];
  };
  const item = (ordenada: boolean, valor: string) => {
    fecharParagrafo();
    const ultimo = out.at(-1);
    if (ultimo?.tipo === 'lista' && ultimo.ordenada === ordenada) ultimo.itens.push(valor);
    else out.push({ tipo: 'lista', ordenada, itens: [valor] });
  };

  for (let i = 0; i < linhas.length; i++) {
    const linha = linhas[i];
    if (!linha.trim()) {
      fecharParagrafo();
      continue;
    }
    if (ehLinhaDeTabela(linha) && i + 1 < linhas.length && linhas[i + 1].includes('|') && SEPARADOR.test(linhas[i + 1])) {
      fecharParagrafo();
      const cabecalho = celulas(linha);
      const corpo: string[][] = [];
      i += 2;
      for (; i < linhas.length && ehLinhaDeTabela(linhas[i]); i++) {
        const c = celulas(linhas[i]).slice(0, cabecalho.length);
        while (c.length < cabecalho.length) c.push('');
        corpo.push(c);
      }
      i--;
      out.push({ tipo: 'tabela', cabecalho, linhas: corpo });
      continue;
    }
    const titulo = TITULO.exec(linha);
    if (titulo) {
      fecharParagrafo();
      out.push({ tipo: 'titulo', texto: titulo[1] });
      continue;
    }
    const marcador = MARCADOR.exec(linha);
    if (marcador) {
      item(false, marcador[1].trim());
      continue;
    }
    const numero = NUMERO.exec(linha);
    if (numero) {
      item(true, numero[1].trim());
      continue;
    }
    paragrafo.push(linha.trimEnd());
  }
  fecharParagrafo();
  return out;
}

/** Só o negrito entre dois asteriscos duplos; o resto é texto. */
export function trechos(texto: string): Trecho[] {
  const out: Trecho[] = [];
  let resto = 0;
  for (const m of texto.matchAll(/\*\*(.+?)\*\*/g)) {
    if (m.index > resto) out.push({ texto: texto.slice(resto, m.index), negrito: false });
    out.push({ texto: m[1], negrito: true });
    resto = m.index + m[0].length;
  }
  if (resto < texto.length) out.push({ texto: texto.slice(resto), negrito: false });
  return out;
}

/** A resposta sem as marcas do Markdown, para o aviso lido pelo leitor de tela. */
export function semMarcas(texto: string): string {
  const limpo = (t: string) =>
    trechos(t)
      .map((x) => x.texto)
      .join('');
  return blocos(texto)
    .flatMap((b) => {
      if (b.tipo === 'lista') return b.itens.map(limpo);
      if (b.tipo === 'tabela') return [b.cabecalho, ...b.linhas].map((l) => l.map(limpo).join(': '));
      return [limpo(b.texto)];
    })
    .join('\n');
}
