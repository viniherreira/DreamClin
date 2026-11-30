import { signed } from '@/flow/http';
import { MANIFEST } from '@/flow/manifest';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const checked = await signed(request);
  return checked instanceof Response ? checked : Response.json(MANIFEST);
}
