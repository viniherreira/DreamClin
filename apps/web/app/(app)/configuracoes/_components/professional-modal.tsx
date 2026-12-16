'use client';

import { useActionState, useEffect, useId, useState } from 'react';
import { createProfessional, updateProfessional, type ProfessionalFormState } from '../professional-actions';
import { useModalFocus } from '@/components/use-modal-focus';
import { useSegment } from '@/components/segment-provider';
import { councilsOf, KEEP_COUNCIL, OTHER_COUNCIL, parseRegistration, specialtiesOf, UFS } from '@/lib/segment';
import { PROFESSIONAL_PALETTE } from './constants';

export interface ProfessionalModalData {
  id: string;
  name: string;
  specialty: string | null;
  registration: string | null;
  council: string | null;
  councilNumber: string | null;
  councilUf: string | null;
  color: string | null;
  commissionPercent: number | null;
}

interface Props {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
  professional?: ProfessionalModalData | null;
  defaultColor: string;
}

const campo =
  'h-10 w-full rounded-md border border-border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/**
 * Conselho, número e UF. A lista e o primeiro da lista seguem o tipo da
 * clínica. Registro antigo, num campo só, é separado quando dá para ter
 * certeza; quando não dá, pode ficar como está.
 */
function CouncilFields({
  professional,
  fieldErr,
}: {
  professional?: ProfessionalModalData | null;
  fieldErr: (k: string) => string | undefined;
}) {
  const { segment, t } = useSegment();
  const opcoes = councilsOf(segment);
  const salvo =
    professional?.council && professional.councilNumber && professional.councilUf
      ? { council: professional.council, councilNumber: professional.councilNumber, councilUf: professional.councilUf }
      : parseRegistration(professional?.registration);
  const antigo = !salvo && professional?.registration ? professional.registration : null;
  const naLista = salvo ? opcoes.some((o) => o.value === salvo.council) : false;
  const [council, setCouncil] = useState(antigo ? KEEP_COUNCIL : salvo ? (naLista ? salvo.council : OTHER_COUNCIL) : t('profissional_conselho'));
  const erro = fieldErr('council') ?? fieldErr('councilNumber') ?? fieldErr('councilUf');

  return (
    <fieldset className="space-y-1.5" aria-describedby={`prof-council-help${erro ? ' prof-council-err' : ''}`}>
      <legend className="text-sm font-medium">Registro no conselho</legend>
      <div className="grid grid-cols-[1fr_5rem] gap-2">
        <label className="col-span-2">
          <span className="sr-only">Conselho</span>
          <select name="council" value={council} onChange={(e) => setCouncil(e.target.value)} className={campo}>
            {antigo && <option value={KEEP_COUNCIL}>Manter como está: {antigo}</option>}
            {opcoes.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        {council === OTHER_COUNCIL && (
          <label className="col-span-2">
            <span className="sr-only">Nome do conselho</span>
            <input name="councilOther" type="text" maxLength={20} defaultValue={salvo && !naLista ? salvo.council : ''} placeholder="Sigla do conselho" className={campo} />
          </label>
        )}
        {council !== KEEP_COUNCIL && (
          <>
            <label>
              <span className="sr-only">Número do registro</span>
              <input name="councilNumber" type="text" maxLength={20} defaultValue={salvo?.councilNumber ?? ''} placeholder="Número" aria-invalid={!!fieldErr('councilNumber')} className={campo} />
            </label>
            <label>
              <span className="sr-only">UF do registro</span>
              <select name="councilUf" defaultValue={salvo?.councilUf ?? ''} aria-invalid={!!fieldErr('councilUf')} className={campo}>
                <option value="">UF</option>
                {UFS.map((uf) => (
                  <option key={uf} value={uf}>
                    {uf}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>
      {erro && (
        <p id="prof-council-err" role="alert" className="text-xs text-destructive">
          {erro}
        </p>
      )}
      <p id="prof-council-help" className="text-xs text-muted-foreground">
        Sai nos orçamentos, contratos e recibos em que este profissional é o responsável. Sem registro, deixe número e UF em branco.
      </p>
    </fieldset>
  );
}

export function ProfessionalModal({ open, onClose, onSuccess, professional, defaultColor }: Props) {
  const isEdit = !!professional;
  const { segment, t } = useSegment();
  const titleId = useId();
  const [color, setColor] = useState(defaultColor);

  const action = isEdit
    ? updateProfessional.bind(null, professional!.id)
    : createProfessional;
  const [state, formAction, pending] = useActionState<ProfessionalFormState | null, FormData>(
    action,
    null,
  );

  // Reset local state each time the modal opens.
  useEffect(() => {
    if (open) {
      setColor(professional?.color ?? defaultColor);
    }
  }, [open, professional, defaultColor]);

  // Close on success.
  useEffect(() => {
    if (state?.success) onSuccess();
  }, [state, onSuccess]);

  const caixaRef = useModalFocus(open, onClose);

  if (!open) return null;

  const errors = state && !state.success ? state.errors : {};
  const fieldErr = (k: string) => errors[k]?.[0];

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <div
        className="absolute inset-0 bg-overlay backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={caixaRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative z-10 w-full max-w-md rounded-t-2xl border border-border bg-surface p-6 shadow-2xl sm:rounded-2xl"
      >
        <div className="mb-5 flex items-start justify-between">
          <div>
            <h2 id={titleId} className="text-lg font-semibold tracking-tight">
              {isEdit ? 'Editar profissional' : 'Novo profissional'}
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              A cor identifica o profissional na agenda.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="-mr-2 -mt-1 rounded-md p-1.5 text-muted-foreground hover:bg-surface-alt hover:text-foreground transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
          </button>
        </div>

        <form action={formAction} className="space-y-4">
          {state && !state.success && state.message && (
            <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {state.message}
            </p>
          )}

          <div className="space-y-1.5">
            <label htmlFor="prof-name" className="text-sm font-medium">
              Nome <span className="text-destructive">*</span>
            </label>
            <input
              data-autofocus
              id="prof-name"
              name="name"
              type="text"
              required
              defaultValue={professional?.name ?? ''}
              aria-required="true"
              aria-invalid={!!fieldErr('name')}
              aria-describedby={fieldErr('name') ? 'prof-name-err' : undefined}
              placeholder="Ex: Dra. Ana Costa"
              className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            />
            {fieldErr('name') && (
              <p id="prof-name-err" className="text-xs text-destructive">{fieldErr('name')}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="prof-specialty" className="text-sm font-medium">
              Especialidade
            </label>
            <datalist id="prof-specialty-list">
              {specialtiesOf(segment).map((e) => (
                <option key={e} value={e} />
              ))}
            </datalist>
            <input
              id="prof-specialty"
              name="specialty"
              type="text"
              defaultValue={professional?.specialty ?? ''}
              list="prof-specialty-list"
              maxLength={80}
              placeholder={t('especialidade_exemplo')}
              className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            />
          </div>

          <CouncilFields key={professional?.id ?? 'novo'} professional={professional} fieldErr={fieldErr} />

          <div className="space-y-1.5">
            <label htmlFor="prof-commission" className="text-sm font-medium">
              Comissão (%) <span className="font-normal text-muted-foreground">(opcional)</span>
            </label>
            <input
              id="prof-commission"
              name="commissionPercent"
              type="text"
              inputMode="decimal"
              maxLength={6}
              defaultValue={professional?.commissionPercent != null ? String(professional.commissionPercent).replace('.', ',') : ''}
              placeholder="Ex: 35"
              aria-describedby="prof-commission-help"
              className="h-10 w-full max-w-[10rem] rounded-md border border-border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            />
            <p id="prof-commission-help" className="text-xs text-muted-foreground">
              Repasse sobre a produção (atendimentos concluídos), calculado no Financeiro.
            </p>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Cor na agenda</legend>
            <input type="hidden" name="color" value={color} />
            <div role="radiogroup" aria-label="Cor do profissional" className="flex flex-wrap gap-2">
              {PROFESSIONAL_PALETTE.map((c) => {
                const selected = c.toLowerCase() === color.toLowerCase();
                return (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={`Cor ${c}`}
                    onClick={() => setColor(c)}
                    className={`h-8 w-8 rounded-full transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                      selected ? 'ring-2 ring-offset-2 ring-offset-surface ring-foreground' : ''
                    }`}
                    style={{ backgroundColor: c }}
                  >
                    {selected && (
                      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="mx-auto"><path d="M20 6 9 17l-5-5" /></svg>
                    )}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-md border border-border px-4 text-sm font-medium hover:bg-surface-alt transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={pending}
              className="h-10 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover transition-colors disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {pending ? 'Salvando...' : isEdit ? 'Salvar' : 'Adicionar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
