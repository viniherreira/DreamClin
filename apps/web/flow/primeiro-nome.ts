/**
 * O que sai de um nome para o agente, e dele para o provedor do modelo. Nome de
 * lead vem do WhatsApp e pode ser o telefone ou um e-mail: esses não saem.
 */
const TITULO = /^(dr|dra|sr|sra|prof|profa)\.?$/i;
/** O nome que o sistema dá a quem não tem. */
const SEM_CADASTRO = 'Contato do WhatsApp';

export function primeiroNome(nome: string): string {
  const limpo = nome.trim();
  if (limpo === SEM_CADASTRO) return limpo;
  const [primeira = '', segunda = ''] = limpo.split(/\s+/);
  const titulo = TITULO.test(primeira);
  const palavra = titulo ? segunda : primeira;
  if (!/\p{L}/u.test(palavra) || /@|(\d\D*){3}/.test(palavra)) return 'sem nome';
  return titulo ? `${primeira} ${palavra}` : palavra;
}
