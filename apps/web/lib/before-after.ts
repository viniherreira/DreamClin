import type { MapView } from './aesthetic';
import { signatureState } from './signature';

/**
 * Antes e depois: os ângulos das fotos, a comparação e a autorização de uso de
 * imagem. Puro: a ficha, o envio pelo celular, a exportação e os testes leem
 * daqui.
 */

export const ANGLES = {
  FRENTE: { label: 'Frente', tip: 'Olhar reto para a câmera, queixo na linha.', figure: 'FACE_FRONT' },
  DIR_45: { label: '45° direito', tip: 'Metade do caminho até o perfil, mostrando o lado direito.', figure: null },
  ESQ_45: { label: '45° esquerdo', tip: 'Metade do caminho até o perfil, mostrando o lado esquerdo.', figure: null },
  PERFIL_DIR: { label: 'Perfil direito', tip: 'De lado, mostrando o lado direito. A outra sobrancelha não aparece.', figure: 'FACE_RIGHT' },
  PERFIL_ESQ: { label: 'Perfil esquerdo', tip: 'De lado, mostrando o lado esquerdo. A outra sobrancelha não aparece.', figure: 'FACE_LEFT' },
  LIVRE: { label: 'Outra área', tip: 'Dê um nome (por exemplo, abdômen de frente) e repita a mesma distância na próxima foto.', figure: null },
} as const satisfies Record<string, { label: string; tip: string; figure: MapView | null }>;
export type Angle = keyof typeof ANGLES;
export const ANGLE_KEYS = Object.keys(ANGLES) as Angle[];
export const isAngle = (v: unknown): v is Angle => typeof v === 'string' && Object.hasOwn(ANGLES, v);

/** O nome do ângulo livre, limpo. */
export const cleanAngleLabel = (v: unknown): string | null => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, 60) : '') || null;
export const angleName = (angle: Angle, label: string | null): string => (angle === 'LIVRE' ? (label ?? ANGLES.LIVRE.label) : ANGLES[angle].label);
/** Duas fotos só se comparam no mesmo ângulo; no livre, com o mesmo nome. */
export const angleKey = (angle: Angle, label: string | null): string => (angle === 'LIVRE' ? `LIVRE:${(label ?? '').toLowerCase()}` : angle);

/** Só o que o gerador da imagem sabe abrir. O navegador converte as outras antes de enviar. */
export const PHOTO_TYPES = ['image/jpeg', 'image/png'] as const;
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export interface PhotoRow {
  id: string;
  fileId: string;
  angle: Angle;
  angleLabel: string | null;
  /** Dia do atendimento (AAAA-MM-DD). */
  takenOn: string;
  procedureId: string | null;
}

/** Os grupos que dá para comparar: mesmo ângulo, duas fotos ou mais, da mais antiga para a mais nova. */
export function comparableGroups<T extends PhotoRow>(photos: readonly T[]): { key: string; name: string; photos: T[] }[] {
  const grupos = new Map<string, { key: string; name: string; photos: T[] }>();
  for (const p of [...photos].sort((a, b) => a.takenOn.localeCompare(b.takenOn))) {
    const key = angleKey(p.angle, p.angleLabel);
    const g = grupos.get(key) ?? { key, name: angleName(p.angle, p.angleLabel), photos: [] };
    g.photos.push(p);
    grupos.set(key, g);
  }
  const ordem = (k: string) => ANGLE_KEYS.indexOf(k.split(':')[0] as Angle);
  return [...grupos.values()].filter((g) => g.photos.length > 1).sort((a, b) => ordem(a.key) - ordem(b.key) || a.name.localeCompare(b.name));
}

/** Por que as duas fotos não podem virar uma comparação; nulo quando podem. */
export function pairProblem(before: PhotoRow & { patientId: string }, after: PhotoRow & { patientId: string }): string | null {
  if (before.id === after.id) return 'Escolha duas fotos diferentes.';
  if (before.patientId !== after.patientId) return 'As fotos são de pacientes diferentes.';
  if (angleKey(before.angle, before.angleLabel) !== angleKey(after.angle, after.angleLabel)) return 'As fotos precisam ser do mesmo ângulo.';
  if (before.takenOn > after.takenOn) return 'A foto de antes é mais nova que a de depois.';
  return null;
}

// ─── Autorização de uso de imagem ───────────────────────────────────────────

export type ConsentKind = 'CLINICAL' | 'DISCLOSURE';
export const CONSENT_KINDS: ConsentKind[] = ['CLINICAL', 'DISCLOSURE'];
export const CONSENT_LABEL: Record<ConsentKind, string> = { CLINICAL: 'Uso clínico', DISCLOSURE: 'Divulgação (redes sociais e site)' };

export type ConsentState = 'NONE' | 'WAITING' | 'SIGNED' | 'REFUSED' | 'EXPIRED' | 'REVOKED';
export const CONSENT_STATE_LABEL: Record<ConsentState, string> = {
  NONE: 'Não pedida',
  WAITING: 'Esperando assinatura',
  SIGNED: 'Assinada',
  REFUSED: 'Recusada',
  EXPIRED: 'Link venceu',
  REVOKED: 'Retirada pelo paciente',
};

/**
 * A situação de uma autorização. Assinada uma vez, vale mesmo que alguém peça a
 * assinatura de novo. Retirada, não volta: precisa de outra.
 */
export function consentState(c: { revokedAt: Date | null; signatures: { status: string; expiresAt: Date }[] } | null, now: Date = new Date()): ConsentState {
  if (!c) return 'NONE';
  if (c.revokedAt) return 'REVOKED';
  const estados = c.signatures.map((s) => signatureState(s, now));
  if (estados.includes('SIGNED')) return 'SIGNED';
  if (estados.some((s) => s === 'PENDING' || s === 'VIEWED')) return 'WAITING';
  return estados.includes('REFUSED') ? 'REFUSED' : estados.length ? 'EXPIRED' : 'NONE';
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** O texto que o paciente assina. Uso clínico e divulgação são documentos separados: um não obriga o outro. */
export function consentDocument(kind: ConsentKind, v: { patient: string; clinic: string }): { title: string; body: string } {
  const paciente = esc(v.patient);
  const clinica = esc(v.clinic);
  if (kind === 'CLINICAL') {
    return {
      title: 'Autorização de uso de imagem: uso clínico',
      body: [
        `<p>Eu, <strong>${paciente}</strong>, autorizo a clínica <strong>${clinica}</strong> a fotografar as áreas tratadas, antes, durante e depois dos procedimentos.</p>`,
        '<p>As fotos servem para planejar o tratamento, acompanhar o resultado e documentar o atendimento. Elas ficam no meu prontuário, guardadas com sigilo, e só a equipe autorizada tem acesso.</p>',
        '<p>Esta autorização não permite publicar minhas fotos nem mostrá-las a pessoas de fora da clínica.</p>',
        '<p>Posso retirar esta autorização quando quiser, avisando a clínica. O que já faz parte do prontuário continua guardado pelo prazo que a lei exige.</p>',
      ].join(''),
    };
  }
  return {
    title: 'Autorização de uso de imagem: divulgação',
    body: [
      `<p>Eu, <strong>${paciente}</strong>, autorizo a clínica <strong>${clinica}</strong> a divulgar fotos do meu tratamento, inclusive comparações de antes e depois, nas redes sociais, no site e em materiais da clínica.</p>`,
      '<p>Meu nome e meus outros dados não serão publicados junto com as fotos. Sei que meu rosto pode aparecer e que outras pessoas podem salvar ou compartilhar o que for publicado.</p>',
      '<p>Esta autorização é gratuita e opcional. Meu atendimento e o preço do tratamento não dependem dela.</p>',
      '<p>Posso retirar esta autorização quando quiser, avisando a clínica. A partir do aviso, a clínica para de publicar e apaga as publicações que controla.</p>',
    ].join(''),
  };
}
