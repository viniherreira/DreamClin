import { flowConfig } from '@/flow/config';
import { trocarCodigo } from '@/flow/oauth';

export const dynamic = 'force-dynamic';

/** Pública no middleware: quem prova que é o riaflo é o `client_secret`. */
export async function POST(request: Request) {
  const config = flowConfig();
  if (!config) return new Response(null, { status: 404 });
  const corpo = Number(request.headers.get('content-length') ?? 0) > 10_000 ? '' : await request.text();
  const { status, body } = await trocarCodigo(new URLSearchParams(corpo.slice(0, 10_000)), config);
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}
