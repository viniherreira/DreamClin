import { describe, expect, it } from 'vitest';
import { primeiroNome } from './primeiro-nome';

describe('primeiro nome', () => {
  it.each([
    ['Maria Souza', 'Maria'],
    ['  João   de Lima ', 'João'],
    ['Dra. Ana Lima', 'Dra. Ana'],
    ['Dr Pedro Sá', 'Dr Pedro'],
    ['Contato do WhatsApp', 'Contato do WhatsApp'],
  ])('%s vira %s', (nome, esperado) => expect(primeiroNome(nome)).toBe(esperado));

  // Nome de contato do WhatsApp é o que a pessoa quiser: telefone, e-mail, emoji.
  it.each(['11987654321', '(11) 98765-4321', '+55 11 98765-4321', 'joana@exemplo.com', 'Joana11987654321', '✨', 'Dra.', ''])(
    '"%s" não sai',
    (nome) => expect(primeiroNome(nome)).toBe('sem nome'),
  );
});
