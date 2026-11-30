import { describe } from '@/flow/describe';
import { json, signed, tenantOf } from '@/flow/http';
import type { Args } from '@/flow/tools';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const checked = await signed(request);
  if (checked instanceof Response) return checked;
  const payload = json(checked.body);
  const tenantId = await tenantOf(payload?.external_ref);
  if (!payload || !tenantId || typeof payload.tool !== 'string') return Response.json({ ok: false });
  const lines = await describe(tenantId, payload.tool, (payload.args ?? {}) as Args);
  return Response.json(lines ? { ok: true, lines } : { ok: false });
}
