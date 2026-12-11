import { receive } from '@/flow/events';
import { json, signed } from '@/flow/http';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const checked = await signed(request);
  if (checked instanceof Response) return checked;
  const event = json(checked.body);
  if (!event) return new Response(null, { status: 400 });
  await receive(event);
  return Response.json({ ok: true });
}
