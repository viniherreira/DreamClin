interface Param {
  role: 'user' | 'assistant';
  content: string | { type: string; text?: string }[];
}
export interface Bolha {
  autor: 'voce' | 'assistente';
  texto: string;
}

/** A marca que o cérebro põe no bloco de contexto; não é mostrada. */
const MARCA_CONTEXTO = '[contexto]';

/** O histórico da API vira o que a pessoa vê: suas perguntas e as respostas em texto. */
export function bolhas(params: Param[]): Bolha[] {
  const out: Bolha[] = [];
  for (const p of params) {
    const blocos = typeof p.content === 'string' ? [{ type: 'text' as const, text: p.content }] : p.content;
    const texto = (blocos ?? [])
      .flatMap((b) => (b.type === 'text' && b.text && !b.text.startsWith(MARCA_CONTEXTO) ? [b.text] : []))
      .join('')
      .trim();
    if (texto) out.push({ autor: p.role === 'user' ? 'voce' : 'assistente', texto });
  }
  return out;
}
