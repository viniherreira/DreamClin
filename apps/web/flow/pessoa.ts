import 'server-only';

/**
 * Para quem o agente está agindo. O Flow manda só o identificador; o cargo e a
 * vaga vêm do nosso banco, nunca de quem chamou.
 */
import { getTenantClient } from '@clinicaiq/db';
import { getTenantModules } from '@/lib/access';
import { effectiveRights } from '@/lib/crm-rights';
import { can, type Capability, type Role } from '@/lib/permissions';
import { fail, type Result } from './tools';

const CAPACIDADE: Record<string, Capability> = {
  listar_profissionais: 'agenda',
  listar_procedimentos: 'agenda',
  agenda_do_dia: 'agenda',
  horarios_livres: 'agenda',
  agendamentos_do_paciente: 'agenda',
  buscar_paciente: 'pacientes',
  faturamento: 'financeiro',
  saldo_devedor: 'financeiro',
  buscar_orcamentos: 'financeiro',
  listar_leads: 'crm',
  criar_agendamento: 'agenda',
  remarcar_agendamento: 'agenda',
  confirmar_agendamento: 'agenda',
  cancelar_agendamento: 'agenda',
};

/** Dinheiro e leads nunca saem sem saber quem pergunta. */
const EXIGE_PESSOA = new Set(['faturamento', 'saldo_devedor', 'buscar_orcamentos', 'listar_leads']);

export interface Pessoa {
  userId: string;
  role: Role;
  /** No CRM, "só os dele": os seus e os sem responsável. */
  soOsMeusLeads: boolean;
}

const NEGADO = fail('forbidden', 'o perfil de quem perguntou não alcança essa informação');

export async function autorizar(
  tenantId: string,
  tool: string,
  ref: string | undefined,
): Promise<{ pessoa: Pessoa | null } | Result> {
  if (ref === undefined) {
    return EXIGE_PESSOA.has(tool) ? fail('person_required', 'falta saber quem está perguntando') : { pessoa: null };
  }
  const user = await getTenantClient(tenantId).user.findFirst({
    where: { id: ref, active: true },
    select: { id: true, role: true, crmSeat: true, crmRole: true, crmRights: true },
  });
  const capacidade = Object.hasOwn(CAPACIDADE, tool) ? CAPACIDADE[tool] : null;
  if (!user || !capacidade || !can(user.role, capacidade)) return NEGADO;

  let soOsMeusLeads = false;
  if (capacidade === 'crm') {
    const modules = await getTenantModules(tenantId);
    const direitos = effectiveRights(user.role, user.crmRole, user.crmRights);
    const vaga = user.crmSeat || modules.crmWholeTeam;
    if (!modules.crm || !vaga || direitos.leads.view === 'none') return NEGADO;
    soOsMeusLeads = direitos.leads.view === 'own';
  }
  return { pessoa: { userId: user.id, role: user.role as Role, soOsMeusLeads } };
}
