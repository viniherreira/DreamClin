import { describe, expect, it } from 'vitest';
import { bolhas } from './mensagens';

describe('o histórico na tela', () => {
  it('mostra perguntas e respostas, sem o contexto nem as ferramentas', () => {
    expect(
      bolhas([
        { role: 'user', content: [{ type: 'text', text: '[contexto] Hoje é 2026-12-01.' }, { type: 'text', text: 'quem vem?' }] },
        { role: 'assistant', content: [{ type: 'tool_use' }] },
        { role: 'user', content: [{ type: 'tool_result' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'Ninguém.' }] },
      ]),
    ).toEqual([
      { autor: 'voce', texto: 'quem vem?' },
      { autor: 'assistente', texto: 'Ninguém.' },
    ]);
  });
});
