'use server';

import { revalidatePath } from 'next/cache';
import { encrypt } from '@clinicaiq/db';
import { finWrite } from '@/fin/guard';
import { healthReceiptOn } from '@/fin/health-receipt';
import { isValidCPF, onlyDigits } from '@/lib/document';
import { isHealthOccupation, MAX_REGISTRY, plainText } from '@/lib/financeiro/health-receipt';
import { z } from '@/lib/zod';

const schema = z.object({
  professionalId: z.string().min(1).max(64),
  /** Em branco mantém o CPF que já está guardado. */
  cpf: z.string().trim().max(20),
  occupation: z.string().refine(isHealthOccupation, 'Escolha a ocupação.'),
  registry: z.string().trim().max(MAX_REGISTRY, `O registro tem até ${MAX_REGISTRY} caracteres.`),
});

/** Guarda o CPF (cifrado), a ocupação e o registro do profissional no Carnê-Leão. */
export async function saveHealthProfile(input: z.input<typeof schema>): Promise<{ ok: true } | { ok: false; message: string }> {
  const gate = await finWrite('fin_config');
  if (!gate.ok) return { ok: false, message: gate.message };
  const { tenantId, userId, db } = gate.ctx;
  if (!(await healthReceiptOn(tenantId))) return { ok: false, message: 'Esta função ainda não está liberada para esta clínica.' };
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? 'Confira os campos.' };
  const { professionalId, cpf, occupation, registry } = parsed.data;
  const atual = await db.professional.findFirst({ where: { id: professionalId }, select: { cpfEncrypted: true } });
  if (!atual) return { ok: false, message: 'Profissional não encontrado.' };
  if (!cpf && !atual.cpfEncrypted) return { ok: false, message: 'Preencha o CPF do profissional.' };
  if (cpf && !isValidCPF(cpf)) return { ok: false, message: 'Este CPF não é válido. Confira os números.' };
  const chave = process.env.ENCRYPTION_MASTER_KEY;
  if (!chave) return { ok: false, message: 'Não foi possível salvar agora. Tente de novo mais tarde.' };
  await db.professional.updateMany({
    where: { id: professionalId },
    data: { ...(cpf ? { cpfEncrypted: encrypt(onlyDigits(cpf), chave, tenantId) } : {}), healthOccupation: occupation, healthRegistry: plainText(registry, MAX_REGISTRY) || null },
  });
  await db.auditLog.create({ data: { tenantId, userId, action: 'HEALTH_RECEIPT_PROFILE', entity: 'Professional', entityId: professionalId, metadata: { trocouCpf: Boolean(cpf) } } });
  revalidatePath('/financeiro/relatorios/receita-saude');
  return { ok: true };
}
