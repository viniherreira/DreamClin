import { execute } from '@/flow/execute';
import { json, signed, tenantOf } from '@/flow/http';
import { fail, type Args } from '@/flow/tools';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const checked = await signed(request);
  if (checked instanceof Response) return checked;
  const payload = json(checked.body);
  const { action_id: actionId, tool } = payload ?? {};
  if (!payload || typeof actionId !== 'string' || typeof tool !== 'string') return new Response(null, { status: 400 });
  const tenantId = await tenantOf(payload.external_ref);
  if (!tenantId) return Response.json(fail('not_enabled', 'esta clínica não está ligada ao Flow'));
  return Response.json(await execute(tenantId, tool, (payload.args ?? {}) as Args, actionId));
}
