/**
 * A pessoa pediu para não receber mais mensagens? Só quando a mensagem inteira é
 * o pedido: "sair" sim, "vou sair mais cedo" não.
 */
const PEDIDOS = new Set(['sair', 'parar', 'pare', 'stop', 'descadastrar', 'descadastre', 'nao quero receber', 'nao quero mais receber', 'nao quero receber mensagens', 'nao quero mais receber mensagens', 'parar mensagens', 'parar promocoes']);

export function isStopRequest(text: string | null | undefined): boolean {
  const t = (text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
  return PEDIDOS.has(t);
}
