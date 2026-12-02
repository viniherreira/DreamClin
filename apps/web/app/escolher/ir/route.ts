import { NextResponse, type NextRequest } from 'next/server';
import { currentIsPlatformAdmin } from '@/lib/platform-admin-server';
import { ESPACO_COOKIE, parseEspaco } from '@/lib/platform-admin';

/**
 * Grava a escolha do admin (painel ou clínica) e leva até lá. O cookie vale
 * até fechar o navegador; quem não é admin só é levado à clínica.
 */
export async function GET(request: NextRequest) {
  const para = parseEspaco(request.nextUrl.searchParams.get('para')) ?? 'clinica';
  if (!(await currentIsPlatformAdmin())) {
    return NextResponse.redirect(new URL('/dashboard', request.url));
  }
  const res = NextResponse.redirect(new URL(para === 'admin' ? '/admin' : '/dashboard', request.url));
  res.cookies.set(ESPACO_COOKIE, para, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  });
  return res;
}
