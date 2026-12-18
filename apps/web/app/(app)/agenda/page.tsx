import { Suspense } from 'react';
import { getAgendaData, getPrefillPatient } from './actions';
import { AgendaShell } from './_components/agenda-shell';
import { clinicToday } from '@/lib/tz';

export const metadata = { title: 'Agenda' };

interface PageProps {
  searchParams: Promise<{ date?: string; view?: string; novo?: string; paciente?: string; hora?: string; profissional?: string; protese?: string }>;
}

export default async function AgendaPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const dateStr = params.date ?? clinicToday();
  const view = (params.view === 'week' || params.view === 'month' ? params.view : 'day') as 'day' | 'week' | 'month';

  const [data, prefillPatient] = await Promise.all([
    getAgendaData(dateStr, view),
    params.novo === '1' && params.paciente ? getPrefillPatient(params.paciente) : Promise.resolve(null),
  ]);

  const hora = /^\d{2}:\d{2}$/.test(params.hora ?? '') ? params.hora : undefined;
  const prefillSlot = params.novo === '1' && (hora || params.profissional || params.protese) ? { time: hora, professionalId: params.profissional || undefined, prostheticOrderId: params.protese || undefined } : null;

  return (
    <Suspense>
      {/* Trocar a unidade no topo recomeça a agenda com os dados da outra unidade. */}
      <AgendaShell
        key={data.unit.id}
        initialDate={dateStr}
        initialView={view}
        initialData={data}
        prefillPatient={prefillPatient}
        prefillSlot={prefillSlot}
      />
    </Suspense>
  );
}
