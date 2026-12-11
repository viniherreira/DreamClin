import { NextResponse } from 'next/server';
import { decrypt, prisma } from '@clinicaiq/db';
import { renderPatientDocumentPdf } from '@/lib/patient-docs';
import { signedPdfAvailable } from '@/lib/signature';
import { instantDateTimeBR } from '@/lib/tz';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function expiredPage() {
  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Link expirado</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;color:#1f2937;text-align:center"><h1 style="font-size:1.25rem">Este link não está mais disponível</h1><p>O PDF assinado fica disponível por 30 dias. Para ter uma cópia, peça à clínica.</p></body></html>`;
  return new NextResponse(html, { status: 410, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' } });
}

/** O PDF assinado, com a página de comprovação. Só depois de assinado, e por 30 dias. */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[\w-]{20,64}$/.test(token)) return new NextResponse('Não encontrado.', { status: 404 });
  const r = await prisma.signatureRequest.findUnique({
    where: { token },
    select: { tenantId: true, status: true, documentId: true, signedAt: true, signerName: true, method: true, drawing: true, ip: true, userAgent: true, pdfHash: true, patientId: true },
  });
  if (!r || r.status !== 'SIGNED' || !r.signedAt) return new NextResponse('Não encontrado.', { status: 404 });
  // O link não serve o PDF para sempre: passado o prazo, a cópia é com a clínica.
  if (!signedPdfAvailable(r.signedAt)) return expiredPage();
  const p = await prisma.patient.findUnique({ where: { id: r.patientId }, select: { cpfEncrypted: true } });
  let cpf = '';
  try {
    cpf = p?.cpfEncrypted ? decrypt(p.cpfEncrypted, process.env.ENCRYPTION_MASTER_KEY ?? '', r.tenantId) : '';
  } catch {}
  const bytes = await renderPatientDocumentPdf(r.tenantId, r.documentId, {
    signedAt: instantDateTimeBR(r.signedAt),
    signerName: r.signerName ?? '',
    cpf: cpf ? `${cpf.slice(0, 3)}.***.***-${cpf.slice(-2)}` : undefined,
    method: r.method === 'DRAWN' ? 'DRAWN' : 'ACCEPTED',
    drawing: r.drawing ?? undefined,
    ip: r.ip ?? undefined,
    userAgent: r.userAgent ?? undefined,
    hash: r.pdfHash ?? '',
    code: `DOC-${r.documentId.slice(-6).toUpperCase()}`,
  });
  if (!bytes) return new NextResponse('Não encontrado.', { status: 404 });
  return new NextResponse(new Uint8Array(bytes), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="documento-assinado.pdf"', 'Cache-Control': 'private, no-store' },
  });
}
