import * as React from 'react';
import { ImageResponse } from 'next/og';
import { NextResponse } from 'next/server';
import { aestheticGate } from '@/lib/aesthetic-server';
import { pairProblem, type Angle } from '@/lib/before-after';
import { contentMatchesType } from '@/lib/file-sniff';
import { dateToDay, dayBR } from '@/lib/financeiro/dates';
import { downloadObject } from '@/lib/storage';
import { loadConsents } from '../before-after-data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const LARGURA = 1600;
const FOTO = 1000;
const FAIXA = 110;

/**
 * A comparação em uma imagem só, para a clínica publicar. A trava é aqui: sem a
 * autorização de divulgação assinada e em vigor, a imagem não sai, nem pelo
 * endereço direto. Cada exportação fica na auditoria.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await aestheticGate('antes_depois', false);
  if (!gate.ok) return new NextResponse(gate.message, { status: 403 });
  const { db, tenantId, userId } = gate.ctx;
  const { id: patientId } = await params;
  const q = new URL(req.url).searchParams;

  const divulgacao = (await loadConsents(tenantId, patientId)).find((c) => c.kind === 'DISCLOSURE');
  if (divulgacao?.state !== 'SIGNED') return new NextResponse('O paciente ainda não assinou a autorização de divulgação. Sem ela a imagem não pode ser exportada.', { status: 403 });

  const ids = [q.get('antes') ?? '', q.get('depois') ?? ''];
  const fotos = await db.beforeAfterPhoto.findMany({ where: { id: { in: ids }, patientId }, include: { file: { select: { bucketPath: true, mimeType: true } } } });
  const [antes, depois] = ids.map((id) => fotos.find((f) => f.id === id));
  if (!antes || !depois) return new NextResponse('Foto não encontrada.', { status: 404 });
  const linha = (f: typeof antes) => ({ ...f, angle: f.angle as Angle, takenOn: dateToDay(f.takenOn) });
  const problema = pairProblem(linha(antes), linha(depois));
  if (problema) return new NextResponse(problema, { status: 400 });

  const imagens = await Promise.all(
    [antes, depois].map(async (f) => {
      const o = await downloadObject(f.file.bucketPath);
      if (!o) return null;
      // O gerador da imagem só abre JPG e PNG: confere pelo conteúdo.
      const tipo = ['image/jpeg', 'image/png'].find((t) => contentMatchesType(t, new Uint8Array(o.bytes.slice(0, 32))));
      return tipo ? `data:${tipo};base64,${Buffer.from(o.bytes).toString('base64')}` : null;
    }),
  );
  if (!imagens[0] || !imagens[1]) return new NextResponse('Não foi possível abrir as fotos agora. Tente de novo.', { status: 502 });
  const marca = q.get('marca') === '1' ? ((await db.tenant.findFirst({ where: { id: tenantId }, select: { name: true } }))?.name ?? null) : null;

  await db.auditLog.create({ data: { tenantId, userId, action: 'BEFORE_AFTER_EXPORTED', entity: 'Patient', entityId: patientId, metadata: { before: antes.id, after: depois.id, consentId: divulgacao.id } } });

  const meia = (LARGURA - 8) / 2;
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: '#ffffff' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', width: LARGURA, height: FOTO, position: 'relative' }}>
          {imagens.map((src, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={i} src={src!} alt="" width={meia} height={FOTO} style={{ objectFit: 'cover' }} />
          ))}
          {marca && (
            <div style={{ position: 'absolute', left: 0, bottom: 28, width: LARGURA, display: 'flex', justifyContent: 'center' }}>
              <div style={{ display: 'flex', padding: '10px 26px', borderRadius: 999, background: 'rgba(15,23,42,0.55)', color: '#ffffff', fontSize: 30 }}>{marca}</div>
            </div>
          )}
        </div>
        <div style={{ display: 'flex', width: LARGURA, height: FAIXA, alignItems: 'center', justifyContent: 'space-between' }}>
          {(
            [
              ['Antes', antes],
              ['Depois', depois],
            ] as const
          ).map(([rotulo, f]) => (
            <div key={rotulo} style={{ width: meia, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 18, color: '#0f172a' }}>
              <span style={{ fontSize: 42 }}>{rotulo}</span>
              <span style={{ fontSize: 30, color: '#64748b' }}>{dayBR(dateToDay(f.takenOn))}</span>
            </div>
          ))}
        </div>
      </div>
    ),
    { width: LARGURA, height: FOTO + FAIXA, headers: { 'Content-Disposition': `attachment; filename="antes-e-depois-${dateToDay(depois.takenOn)}.png"`, 'Cache-Control': 'private, no-store' } },
  );
}
