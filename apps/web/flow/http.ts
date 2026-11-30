import 'server-only';

import { prisma } from '@clinicaiq/db';
import { flowConfig } from './config';
import { verify } from './signature';

const MAX_BODY = 100_000;

/** Corpo de uma chamada assinada pelo Flow, ou a resposta de recusa. */
export async function signed(request: Request): Promise<{ body: string } | Response> {
  const config = flowConfig();
  if (!config) return new Response(null, { status: 404 });
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return new Response(null, { status: 413 });
  const body = await request.text();
  if (body.length > MAX_BODY) return new Response(null, { status: 413 });
  if (!verify(config.signingSecret, request.headers.get('flow-signature'), body)) {
    return new Response(null, { status: 401 });
  }
  return { body };
}

/** A clínica de um `external_ref`, só se a ligação estiver ativa. */
export async function tenantOf(externalRef: unknown): Promise<string | null> {
  if (typeof externalRef !== 'string') return null;
  const link = await prisma.flowConnection.findFirst({
    where: { tenantId: externalRef, disabledAt: null },
    select: { tenantId: true },
  });
  return link?.tenantId ?? null;
}

export function json(body: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(body);
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
