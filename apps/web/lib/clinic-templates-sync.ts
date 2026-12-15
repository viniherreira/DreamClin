import 'server-only';

import { getTenantClient, type TemplateStatus } from '@clinicaiq/db';
import { CloudApiError } from '@clinicaiq/whatsapp';
import { META_TEMPLATE_STATUS } from './agenda-templates-sync';
import { activeCloudAccount, cloudClient } from './cloud-account';
import { CLINIC_TEMPLATE, clinicTemplateName, clinicTemplateVersion, readClinicKeys, toClinicTemplate, type ClinicKey, type ClinicPurpose } from './clinic-templates';

/**
 * Os modelos de orçamento, aniversário e campanha na conta oficial da clínica.
 * Nada vai para a Meta sozinho: só quando alguém da clínica clica para mandar.
 */

export interface ApprovedClinicTemplate {
  id: string;
  name: string;
  language: string;
  body: string;
  varKeys: ClinicKey[];
}

const CAMPOS = { id: true, name: true, language: true, body: true, varKeys: true } as const;
const pronto = (t: { id: string; name: string; language: string; body: string; varKeys: unknown } | null): ApprovedClinicTemplate | null => {
  const varKeys = t ? readClinicKeys(t.varKeys) : null;
  return t && varKeys ? { id: t.id, name: t.name, language: t.language, body: t.body, varKeys } : null;
};

/** O aprovado mais novo (ou o de um id), ou null. */
export async function approvedClinicTemplate(tenantId: string, purpose: ClinicPurpose, id?: string): Promise<ApprovedClinicTemplate | null> {
  return pronto(
    await getTenantClient(tenantId).messageTemplate.findFirst({
      where: { purpose, status: 'APPROVED', ...(id ? { id } : {}) },
      orderBy: { createdAt: 'desc' },
      select: CAMPOS,
    }),
  );
}

/** O aprovado com exatamente este corpo: é por ele que a campanha sabe qual modelo mandar. */
export async function approvedCampaignByBody(tenantId: string, body: string): Promise<ApprovedClinicTemplate | null> {
  return pronto(
    await getTenantClient(tenantId).messageTemplate.findFirst({ where: { purpose: 'CAMPAIGN', status: 'APPROVED', body }, orderBy: { createdAt: 'desc' }, select: CAMPOS }),
  );
}

export interface ClinicTemplateView {
  latest: { status: TemplateStatus; rejectedReason: string | null; sourceText: string | null } | null;
  hasApproved: boolean;
}

export async function clinicTemplateView(tenantId: string, purpose: ClinicPurpose): Promise<ClinicTemplateView> {
  const linhas = await getTenantClient(tenantId).messageTemplate.findMany({
    where: { purpose },
    orderBy: { createdAt: 'desc' },
    select: { status: true, rejectedReason: true, sourceText: true },
  });
  return { latest: linhas[0] ?? null, hasApproved: linhas.some((l) => l.status === 'APPROVED') };
}

export interface CampaignText {
  id: string;
  /** Como a clínica escreveu, com {nome}. */
  text: string;
  /** Como a Meta guarda, com {{1}}. */
  body: string;
  status: TemplateStatus;
  rejectedReason: string | null;
}

/** Os textos de campanha da clínica, do mais novo para o mais antigo. */
export async function campaignTexts(tenantId: string): Promise<CampaignText[]> {
  const linhas = await getTenantClient(tenantId).messageTemplate.findMany({
    where: { purpose: 'CAMPAIGN' },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: { id: true, sourceText: true, body: true, status: true, rejectedReason: true },
  });
  return linhas.map((l) => ({ id: l.id, text: l.sourceText ?? l.body, body: l.body, status: l.status, rejectedReason: l.rejectedReason }));
}

export type ClinicSubmit = { ok: true; submitted: boolean } | { ok: false; message: string };

/** Manda o texto para a Meta aprovar, como versão nova. Não repete um texto que já está lá. */
export async function submitClinicTemplate(tenantId: string, purpose: ClinicPurpose, text: string): Promise<ClinicSubmit> {
  const draft = toClinicTemplate(purpose, text);
  if (!draft.ok) return draft;
  const conta = await activeCloudAccount(tenantId);
  if (!conta) return { ok: false, message: 'Conecte a API oficial do WhatsApp primeiro (tela WhatsApp).' };
  const fonte = text.trim();
  const db = getTenantClient(tenantId);
  // Campanha: qualquer texto igual já mandado serve. Os outros: só o último conta,
  // porque voltar a um texto antigo precisa virar o mais novo aprovado.
  const igual = await db.messageTemplate.findFirst({
    where: { purpose, ...(purpose === 'CAMPAIGN' ? { sourceText: fonte } : {}) },
    orderBy: { createdAt: 'desc' },
    select: { sourceText: true },
  });
  if (igual?.sourceText === fonte) return { ok: true, submitted: false };

  const { prefix, category } = CLINIC_TEMPLATE[purpose];
  const nomes = await db.messageTemplate.findMany({ where: { name: { startsWith: `${prefix}_` } }, select: { name: true } });
  let versao = Math.max(0, ...nomes.map((n) => clinicTemplateVersion(purpose, n.name) ?? 0)) + 1;
  const api = cloudClient(conta);
  // O nome pode estar ocupado na Meta (modelo apagado há pouco, ou criado fora do DreamClin).
  for (let tentativa = 0; tentativa < 3; tentativa++, versao++) {
    const name = clinicTemplateName(purpose, versao);
    try {
      const r = await api.createTemplate({ name, category, language: 'pt_BR', body: draft.body, examples: draft.examples });
      await db.messageTemplate.create({
        data: {
          tenantId,
          name,
          language: 'pt_BR',
          category,
          status: META_TEMPLATE_STATUS[r.status] ?? 'PENDING',
          body: draft.body,
          variables: draft.varKeys.length,
          externalId: r.id,
          purpose,
          varKeys: draft.varKeys,
          sourceText: fonte,
        },
      });
      return { ok: true, submitted: true };
    } catch (e) {
      if (e instanceof CloudApiError && /already exists|já existe/i.test(e.message)) continue;
      return { ok: false, message: e instanceof CloudApiError ? e.userMessage : 'Não foi possível guardar o modelo. Tente de novo.' };
    }
  }
  return { ok: false, message: 'A Meta não aceitou o nome do modelo. Tente de novo daqui a pouco.' };
}
