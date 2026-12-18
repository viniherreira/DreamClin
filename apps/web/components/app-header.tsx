'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ChevronRight, Menu, Search, X } from 'lucide-react';
import { can } from '@/lib/permissions';
import { activeHref, navFor } from './app-sidebar';
import { clinicHomeFor, ModuleSwitcher, type Space } from './module-switcher';
import { ThemeToggle } from './theme-toggle';
import { CrmThemeToggle } from './crm-theme';
import { Logo, LogoMark } from './logo';
import { UserMenu } from './user-menu';
import { UnitSwitcher, type UnitChoice } from './unit-switcher';
import { AvailabilityToggle } from './crm-availability';
import { PatientPalette } from './patient-palette';
import { useModalFocus } from './use-modal-focus';

export function AppHeader({
  clinicName,
  userName,
  userEmail,
  role,
  roleLabel,
  canConfig,
  canPlanos,
  platformAdmin = false,
  space = 'clinic',
  showSwitcher = false,
  crmTheme,
  units = null,
  crmOnly = false,
  crmManager,
  crmAvailable,
  patientPalette = false,
  products = false,
  prosthetics = false,
  referrals = false,
  finance = false,
}: {
  /** Paciente e agenda novos: a busca vira a janela do Ctrl+K. */
  patientPalette?: boolean;
  /** Mostra Produtos e lotes no menu (clínica de estética). */
  products?: boolean;
  prosthetics?: boolean;
  referrals?: boolean;
  /** Financeiro completo: o menu do celular mostra os mesmos itens da lateral. */
  finance?: boolean;
  /** É Gestor no CRM: o menu do celular mostra o mesmo que a lateral. */
  crmManager?: boolean;
  /** No CRM: se a pessoa está disponível para receber leads (a chave do topo). */
  crmAvailable?: boolean;
  clinicName: string;
  /** Quem está logado agora — não a clínica, não o dono. */
  userName: string;
  userEmail: string;
  role: string;
  roleLabel: string;
  canConfig: boolean;
  canPlanos: boolean;
  /** Admin do DreamClin: o menu do usuário leva ao painel. */
  platformAdmin?: boolean;
  space?: Space;
  showSwitcher?: boolean;
  /** O tema do CRM vale só nas telas do CRM (no plano só CRM, Configurações usa o menu do CRM e o tema normal). */
  crmTheme?: boolean;
  /** Mais de uma unidade que a pessoa vê: o seletor de unidade. */
  units?: UnitChoice | null;
  /** A clínica contratou só o CRM. */
  crmOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const menuRef = useModalFocus(open, () => setOpen(false));
  const pathname = usePathname();
  const router = useRouter();
  const buscaId = useId();
  const [busca, setBusca] = useState('');
  // O menu do celular precisa esconder exatamente o mesmo que a lateral.
  const itens = navFor(role, space, crmOnly, crmManager, finance, patientPalette, products, prosthetics, referrals);
  const ativo = activeHref(itens, pathname);
  const atual = itens.find((i) => i.href === ativo);
  // A busca rápida de paciente, como a do topo do Clínica nas Nuvens: Enter abre a lista filtrada.
  const buscaPaciente = space === 'clinic' && !crmOnly && can(role, 'pacientes');

  return (
    <>
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-1.5 border-b border-border bg-surface px-3 sm:gap-3 sm:px-6 print:hidden">
        {/* Mobile menu + brand */}
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Abrir menu"
          className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-surface-alt hover:text-foreground transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:hidden"
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
        </button>
        <div className="flex items-center gap-2 md:hidden">
          <LogoMark size="sm" />
        </div>

        {/* No CRM, a mesma chave da lateral da clínica, no topo: o menu do CRM é
            estreito demais para ela. Só no plano Completo (Clínica + CRM). */}
        {space === 'crm' && showSwitcher && !crmOnly && (
          <div className="hidden md:block">
            <ModuleSwitcher space="crm" clinicHome={clinicHomeFor(false)} className="w-56" />
          </div>
        )}

        {atual && (
          <nav aria-label="Você está em" className="hidden min-w-0 items-center gap-1.5 text-sm md:flex">
            {atual.group && atual.group !== atual.label && (
              <>
                <span className="text-muted-foreground">{atual.group}</span>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" aria-hidden="true" />
              </>
            )}
            <span className="truncate font-medium text-foreground" aria-current="page">{atual.label}</span>
          </nav>
        )}

        <div className="flex-1" />

        {units && <UnitSwitcher units={units} />}

        {buscaPaciente && patientPalette && <PatientPalette />}
        {buscaPaciente && !patientPalette && (
          <form
            role="search"
            className="relative hidden w-72 lg:block"
            onSubmit={(e) => {
              e.preventDefault();
              const q = busca.trim();
              setBusca('');
              router.push(q ? `/pacientes?q=${encodeURIComponent(q)}` : '/pacientes');
            }}
          >
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <label htmlFor={buscaId} className="sr-only">Buscar paciente</label>
            <input
              id={buscaId}
              type="search"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar paciente…"
              className="h-9 w-full rounded-lg border border-border bg-surface-alt/60 pl-8 pr-2 text-sm placeholder:text-muted-foreground focus:bg-surface focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
            />
          </form>
        )}
        {buscaPaciente && !patientPalette && (
          <Link
            href="/pacientes"
            aria-label="Buscar paciente"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-surface-alt hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:hidden"
          >
            <Search className="h-5 w-5" aria-hidden="true" />
          </Link>
        )}

        {crmAvailable !== undefined && <AvailabilityToggle initial={crmAvailable} />}
        {/* O CRM guarda o tema dele, à parte do resto (components/crm-theme.tsx). */}
        {(crmTheme ?? space === 'crm') ? <CrmThemeToggle /> : <ThemeToggle />}
        <div className="mx-1 h-6 w-px bg-border" aria-hidden="true" />

        <UserMenu
          userName={userName}
          userEmail={userEmail}
          roleLabel={roleLabel}
          clinicName={clinicName}
          canConfig={canConfig}
          canPlanos={canPlanos}
          platformAdmin={platformAdmin}
        />
      </header>

      {/* Mobile drawer */}
      {open && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-overlay backdrop-blur-[2px]" onClick={() => setOpen(false)} aria-hidden="true" />
          <div ref={menuRef} role="dialog" aria-modal="true" aria-label="Menu" className="absolute inset-y-0 left-0 flex w-64 flex-col bg-surface shadow-2xl animate-fade-in">
            <div className="flex h-16 items-center justify-between px-5">
              <div className="flex items-center gap-2.5">
                <Logo size="md" />
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Fechar menu" className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            {showSwitcher && (
              <div className="px-3">
                <ModuleSwitcher space={space} onNavigate={() => setOpen(false)} clinicHome={clinicHomeFor(crmOnly)} />
              </div>
            )}
            <nav aria-label="Menu principal" className="flex-1 overflow-y-auto p-3">
            <ul className="space-y-1">
              {itens.map((item) => {
                const active = item.href === ativo;
                const Icon = item.icon;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={() => setOpen(false)}
                      aria-current={active ? 'page' : undefined}
                      className={[
                        'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
                        active ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-surface-alt hover:text-foreground',
                      ].join(' ')}
                    >
                      <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
            </nav>
            <div className="border-t border-border px-5 py-3 text-sm text-muted-foreground">{clinicName}</div>
          </div>
        </div>
      )}
    </>
  );
}
