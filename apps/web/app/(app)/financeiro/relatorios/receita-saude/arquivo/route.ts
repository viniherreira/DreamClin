import { NextResponse, type NextRequest } from 'next/server';
import { finRead } from '@/fin/guard';
import { EXPORT_ACTION, exportKey, healthProfessionals, healthReceiptOn, healthReceipts } from '@/fin/health-receipt';
import { writeBlocked } from '@/lib/access';
import { filePartCount, healthReceiptFile, isMonth, plainText } from '@/lib/financeiro/health-receipt';
import { clinicToday } from '@/lib/tz';

/**
 * Baixa o arquivo do mês para o Carnê-Leão Web. Tem CPF de paciente: só quem vê
 * os relatórios do financeiro, e cada download fica na auditoria.
 */
export async function GET(req: NextRequest) {
  const texto = (msg: string, status: number) => new NextResponse(msg, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  const gate = await finRead('fin_relatorios');
  if (!gate.ok) return texto(gate.message, 403);
  const { ctx } = gate;
  if (!(await healthReceiptOn(ctx.tenantId))) return texto('Não encontrado.', 404);
  const sp = req.nextUrl.searchParams;
  const mes = sp.get('mes');
  if (!isMonth(mes) || mes > clinicToday().slice(0, 7)) return texto('Escolha um mês que já começou.', 400);
  const prof = (await healthProfessionals(ctx)).find((p) => p.id === sp.get('profissional'));
  if (!prof) return texto('Profissional não encontrado.', 404);
  if (!prof.cpf || !prof.occupation) return texto('Cadastre antes o CPF e a ocupação do profissional.', 400);

  const { lines } = await healthReceipts(ctx, prof, mes);
  if (!lines.length) return texto('Nenhum recebimento deste mês entra no arquivo.', 400);
  const partes = filePartCount(lines.length);
  const parte = Number(sp.get('parte') ?? 1);
  if (!Number.isInteger(parte) || parte < 1 || parte > partes) return texto('Parte não encontrada.', 404);

  // Conta em só leitura baixa o próprio dado, mas não grava nada.
  if (!(await writeBlocked(ctx.tenantId))) {
    await ctx.db.auditLog.create({
      data: { tenantId: ctx.tenantId, userId: ctx.userId, action: EXPORT_ACTION, entity: 'Professional', entityId: exportKey(prof.id, mes), metadata: { mes, parte, partes, recibos: lines.length } },
    });
  }
  const nome = ['receita-saude', mes, plainText(prof.name, 40).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), partes > 1 ? `parte-${parte}` : null].filter(Boolean).join('-');
  return new NextResponse(healthReceiptFile(lines, { cpf: prof.cpf, occupation: prof.occupation, registry: prof.registry }, parte), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${nome}.csv"`, 'Cache-Control': 'no-store' },
  });
}
