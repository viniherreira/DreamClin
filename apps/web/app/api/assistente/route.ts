import { NextResponse } from 'next/server';
import { getTenantClient } from '@clinicaiq/db';
import { assistenteDa, checarLimites } from '@/assistente/acesso';
import { perguntarAoCerebro } from '@/assistente/cerebro';
import { carregarHistorico, criarConversa, salvarMensagens, type Param } from '@/assistente/historico';
import { clinicNow } from '@/lib/availability';
import { currentAccess } from '@/lib/guard';
import { reportError } from '@/lib/observability';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Depois disso, a conversa fica cara e lenta: melhor começar outra. */
const MAX_MENSAGENS = 60;

const erro = (mensagem: string, status: number, headers?: Record<string, string>) =>
  NextResponse.json({ erro: mensagem }, { status, headers });

export async function POST(req: Request) {
  const acesso = await currentAccess();
  const assistente = acesso ? await assistenteDa(acesso.tenantId) : null;
  // 404, e não 403: para quem não tem, a rota não existe.
  if (!acesso || !assistente) return erro('não encontrado', 404);

  const corpo = (await req.json().catch(() => null)) as { pergunta?: unknown; conversaId?: unknown } | null;
  const pergunta = typeof corpo?.pergunta === 'string' ? corpo.pergunta.trim() : '';
  if (!pergunta || pergunta.length > 2000) return erro('Escreva uma pergunta de até 2000 caracteres.', 400);
  const conversaId = typeof corpo?.conversaId === 'string' ? corpo.conversaId : undefined;

  const limite = await checarLimites(acesso.tenantId, acesso.userId);
  if (!limite.ok) return erro(limite.mensagem, 429, { 'Retry-After': String(limite.retryAfter) });

  let historico: Param[] = [];
  if (conversaId) {
    let salvo: Param[] | null;
    try {
      salvo = await carregarHistorico(acesso.tenantId, acesso.userId, conversaId);
    } catch (e) {
      reportError(e, { area: 'assistente', tenantId: acesso.tenantId, etapa: 'carregarHistorico' });
      return erro('Não deu para abrir essa conversa. Comece outra.', 409);
    }
    if (!salvo) return erro('não encontrado', 404);
    if (salvo.length >= MAX_MENSAGENS) return erro('Essa conversa ficou longa. Comece outra.', 409);
    historico = salvo;
  }

  const eu = await getTenantClient(acesso.tenantId).user.findFirst({ where: { id: acesso.userId }, select: { name: true } });
  let resposta;
  try {
    resposta = await perguntarAoCerebro({
      agentKey: assistente.agentKey,
      person: { ref: acesso.userId, name: (eu?.name || 'Equipe').slice(0, 100) },
      today: clinicNow().date,
      messages: [...historico, { role: 'user', content: pergunta }],
    });
  } catch (e) {
    reportError(e, { area: 'assistente', tenantId: acesso.tenantId, etapa: 'cerebro' });
    return erro('O assistente não respondeu. Tente de novo.', 502);
  }

  const id = conversaId ?? (await criarConversa(acesso.tenantId, acesso.userId, pergunta));
  const { usage } = resposta;
  const ultima = resposta.messages.length - 1;
  await salvarMensagens(
    acesso.tenantId,
    id,
    resposta.messages.map((param, i) => ({
      param,
      // O gasto da pergunta inteira fica na resposta final.
      tools: i === ultima ? resposta.tools.map((t) => t.name) : [],
      model: i === ultima ? usage.model : undefined,
      inputTokens: i === ultima ? usage.input + usage.cache_write : 0,
      cacheReadTokens: i === ultima ? usage.cache_read : 0,
      outputTokens: i === ultima ? usage.output : 0,
    })),
  );
  return NextResponse.json({ conversaId: id, texto: resposta.text }, { headers: { 'Cache-Control': 'no-store' } });
}
