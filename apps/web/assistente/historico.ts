import 'server-only';
import { decrypt, encrypt, prisma } from '@clinicaiq/db';

/** Uma mensagem no formato do provedor: o que o cérebro devolve e recebe de volta. */
export interface Param {
  role: 'user' | 'assistant';
  content: string | Record<string, unknown>[];
}

export interface NovaMensagem {
  param: Param;
  tools: string[];
  model?: string;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
}

export const RETENCAO_DIAS = 30;

const chave = () => {
  const k = process.env.ENCRYPTION_MASTER_KEY;
  if (!k) throw new Error('ENCRYPTION_MASTER_KEY not set');
  return k;
};

export async function criarConversa(tenantId: string, userId: string, titulo: string): Promise<string> {
  const c = await prisma.assistantConversation.create({
    // O título é a pergunta, que pode ter nome de paciente: vai cifrado como as mensagens.
    data: { tenantId, userId, title: encrypt(Array.from(titulo).slice(0, 80).join(''), chave(), tenantId) },
    select: { id: true },
  });
  return c.id;
}

/** Null quando a conversa não existe ou é de outra pessoa: cada um vê só as suas. */
export async function carregarHistorico(tenantId: string, userId: string, conversationId: string): Promise<Param[] | null> {
  const conversa = await prisma.assistantConversation.findFirst({
    where: { id: conversationId, tenantId, userId },
    select: { messages: { orderBy: { seq: 'asc' }, select: { content: true } } },
  });
  if (!conversa) return null;
  const k = chave();
  return conversa.messages.map((m) => JSON.parse(decrypt(m.content, k, tenantId)) as Param);
}

export async function salvarMensagens(tenantId: string, conversationId: string, novas: NovaMensagem[]): Promise<void> {
  if (novas.length === 0) return;
  const k = chave();
  await prisma.$transaction(async (tx) => {
    // Pega o lock da linha da conversa primeiro: gravações concorrentes da
    // mesma conversa esperam aqui e leem o último `seq` já atualizado.
    const travada = await tx.assistantConversation.updateMany({
      where: { id: conversationId, tenantId },
      data: { updatedAt: new Date() },
    });
    if (travada.count === 0) throw new Error('conversa não encontrada');
    const ultima = await tx.assistantMessage.findFirst({
      where: { conversationId, tenantId },
      orderBy: { seq: 'desc' },
      select: { seq: true },
    });
    const base = (ultima?.seq ?? -1) + 1;
    await tx.assistantMessage.createMany({
      data: novas.map((n, i) => ({
        tenantId,
        conversationId,
        seq: base + i,
        role: n.param.role,
        content: encrypt(JSON.stringify(n.param), k, tenantId),
        tools: n.tools,
        model: n.model ?? null,
        inputTokens: n.inputTokens,
        cacheReadTokens: n.cacheReadTokens,
        outputTokens: n.outputTokens,
      })),
    });
  });
}

export async function listarConversas(tenantId: string, userId: string) {
  const cs = await prisma.assistantConversation.findMany({
    where: { tenantId, userId },
    orderBy: { updatedAt: 'desc' },
    take: 20,
    select: { id: true, title: true, updatedAt: true },
  });
  const k = chave();
  const titulo = (t: string, tenant: string) => {
    try {
      return decrypt(t, k, tenant);
    } catch {
      return 'Conversa';
    }
  };
  return cs.map((c) => ({ id: c.id, titulo: titulo(c.title, tenantId), atualizadaEm: c.updatedAt.toISOString() }));
}

/** Chamada pelo cron `reminders`. Apaga conversas paradas há mais de 30 dias (as mensagens vão em cascata). */
export async function apagarAntigas(agora: Date): Promise<number> {
  const corte = new Date(agora.getTime() - RETENCAO_DIAS * 86_400_000);
  const r = await prisma.assistantConversation.deleteMany({ where: { updatedAt: { lt: corte } } });
  return r.count;
}
