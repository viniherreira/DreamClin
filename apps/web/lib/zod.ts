import { z } from 'zod';

/**
 * O zod do app, com as mensagens padrão em português simples.
 *
 * Boa parte dos campos tem a própria mensagem ("Telefone com DDD"); esta vale
 * para os que não têm. Sem ela, a clínica veria o texto em inglês da biblioteca.
 * Importe daqui, e não de 'zod', para a mensagem valer em todo lugar.
 */
z.config({
  customError: (falha) => {
    if (falha.code === 'invalid_type') return falha.input === undefined || falha.input === null ? 'Campo obrigatório.' : 'Valor inválido.';
    if (falha.code === 'too_small') {
      if (falha.origin === 'string') return Number(falha.minimum) <= 1 ? 'Campo obrigatório.' : `Use pelo menos ${falha.minimum} caracteres.`;
      if (falha.origin === 'array') return Number(falha.minimum) <= 1 ? 'Escolha pelo menos um.' : `Escolha pelo menos ${falha.minimum}.`;
      return falha.inclusive === false ? `Use um valor maior que ${falha.minimum}.` : `O mínimo é ${falha.minimum}.`;
    }
    if (falha.code === 'too_big') {
      if (falha.origin === 'string') return `Use no máximo ${falha.maximum} caracteres.`;
      if (falha.origin === 'array') return `Escolha no máximo ${falha.maximum}.`;
      return falha.inclusive === false ? `Use um valor menor que ${falha.maximum}.` : `O máximo é ${falha.maximum}.`;
    }
    if (falha.code === 'invalid_value') return 'Escolha uma das opções.';
    return 'Valor inválido.';
  },
});

export { z };
