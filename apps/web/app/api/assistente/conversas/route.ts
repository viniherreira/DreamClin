import { NextResponse } from 'next/server';
import { assistenteDa } from '@/assistente/acesso';
import { carregarHistorico, listarConversas } from '@/assistente/historico';
import { currentAccess } from '@/lib/guard';
import { reportError } from '@/lib/observability';

export const dynamic = 'force-dynamic';

const naoHa = () => NextResponse.json({ erro: 'não encontrado' }, { status: 404 });

export async function GET(req: Request) {
  const acesso = await currentAccess();
  if (!acesso || !(await assistenteDa(acesso.tenantId))) return naoHa();
  const id = new URL(req.url).searchParams.get('id');
  if (!id) return NextResponse.json({ conversas: await listarConversas(acesso.tenantId, acesso.userId) });
  try {
    const mensagens = await carregarHistorico(acesso.tenantId, acesso.userId, id);
    return mensagens ? NextResponse.json({ mensagens }) : naoHa();
  } catch (e) {
    reportError(e, { area: 'assistente', tenantId: acesso.tenantId, etapa: 'carregarHistorico' });
    return NextResponse.json({ erro: 'Não deu para abrir essa conversa.' }, { status: 409 });
  }
}
