import 'server-only';

/**
 * O "Conectar" do painel do riaflo (OAuth 2.0 com PKCE), em que o DreamClin é o
 * servidor de autorização. O contrato é o do riaflo: `connector-protocol.md`.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { prisma } from '@clinicaiq/db';
import type { FlowConfig } from './config';

const CLIENT_ID = 'dreamclin';
const VALIDADE_MS = 5 * 60_000;

export interface Pedido {
  redirectUri: string;
  state: string;
  codeChallenge: string;
}

const retorno = (config: FlowConfig) => `${config.url}/painel/conexoes/retorno`;
const sha256 = (texto: string, formato: 'hex' | 'base64url' = 'hex') => createHash('sha256').update(texto).digest(formato);
const iguais = (a: string, b: string) => timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));

/** Nulo = pedido torto. Quem chama mostra o erro e **não** redireciona. */
export function lerPedido(params: Record<string, unknown>, config: FlowConfig): Pedido | null {
  const { response_type, client_id, redirect_uri, state, code_challenge, code_challenge_method } = params;
  const ok =
    response_type === 'code' &&
    client_id === CLIENT_ID &&
    redirect_uri === retorno(config) &&
    code_challenge_method === 'S256' &&
    typeof code_challenge === 'string' &&
    /^[A-Za-z0-9_-]{43}$/.test(code_challenge) &&
    typeof state === 'string' &&
    state.length > 0 &&
    state.length <= 512;
  return ok ? { redirectUri: redirect_uri, state, codeChallenge: code_challenge } : null;
}

export const voltaPara = (pedido: Pedido, resposta: { code: string } | { error: 'access_denied' }) =>
  `${pedido.redirectUri}?${new URLSearchParams({ ...resposta, state: pedido.state })}`;

/** Quem decide se uma clínica pode usar a IA somos nós, até a revisão de LGPD. */
export async function pilotoLiberado(tenantId: string): Promise<boolean> {
  const assinatura = await prisma.subscription.findUnique({
    where: { tenantId },
    select: { assistantEnabled: true, plan: { select: { assistantEnabled: true } } },
  });
  return Boolean(assinatura?.assistantEnabled || assinatura?.plan?.assistantEnabled);
}

export async function criarCodigo(pedido: Pedido, quem: { tenantId: string; userId: string }): Promise<string> {
  const code = randomBytes(32).toString('base64url');
  await prisma.flowAuthCode.deleteMany({ where: { tenantId: quem.tenantId, expiresAt: { lt: new Date() } } });
  await prisma.flowAuthCode.create({
    data: {
      tenantId: quem.tenantId,
      userId: quem.userId,
      codeHash: sha256(code),
      codeChallenge: pedido.codeChallenge,
      redirectUri: pedido.redirectUri,
      expiresAt: new Date(Date.now() + VALIDADE_MS),
    },
  });
  return code;
}

const erro = (error: 'invalid_client' | 'invalid_grant' | 'invalid_request') => ({
  status: error === 'invalid_client' ? 401 : 400,
  body: { error },
});

/** A troca do código, chamada pelo servidor do riaflo. */
export async function trocarCodigo(form: URLSearchParams, config: FlowConfig) {
  if (form.get('client_id') !== CLIENT_ID || !iguais(form.get('client_secret') ?? '', config.signingSecret)) {
    return erro('invalid_client');
  }
  const [code, redirectUri, verifier] = ['code', 'redirect_uri', 'code_verifier'].map((campo) => form.get(campo));
  if (form.get('grant_type') !== 'authorization_code' || !code || !redirectUri || !verifier) return erro('invalid_request');

  // Gasta antes de conferir: um código vale uma tentativa só.
  const codeHash = sha256(code);
  const { count } = await prisma.flowAuthCode.updateMany({ where: { codeHash, usedAt: null }, data: { usedAt: new Date() } });
  const guardado = count === 1 ? await prisma.flowAuthCode.findUnique({ where: { codeHash } }) : null;
  if (
    !guardado ||
    guardado.expiresAt <= new Date() ||
    guardado.redirectUri !== redirectUri ||
    sha256(verifier, 'base64url') !== guardado.codeChallenge
  ) {
    return erro('invalid_grant');
  }
  const dono = await prisma.user.findFirst({
    where: { id: guardado.userId, tenantId: guardado.tenantId, role: 'OWNER', active: true },
    select: { tenant: { select: { id: true, name: true } } },
  });
  if (!dono) return erro('invalid_grant');
  return { status: 200, body: { external_ref: dono.tenant.id, name: dono.tenant.name.slice(0, 200) || 'Clínica' } };
}
