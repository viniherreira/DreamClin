import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import type { WhatsAppHealth } from '@/lib/whatsapp';

/** Faixa que avisa quando as mensagens da clínica não estão saindo, com onde resolver. */
export function WhatsAppAlert({ health, className = '' }: { health: WhatsAppHealth; className?: string }) {
  if (!health.problem) return null;
  return (
    <div
      role="status"
      className={`flex flex-wrap items-center gap-2 border-amber-300 bg-amber-50 py-2 text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200 ${className}`}
    >
      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">{health.problem}</span>
      <Link
        href={health.help?.href ?? '/whatsapp'}
        className="shrink-0 font-medium underline hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {health.help?.label ?? (health.paired ? 'Reconectar' : 'Conectar')}
      </Link>
    </div>
  );
}
