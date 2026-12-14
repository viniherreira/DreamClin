import { LoadingLabel, Skeleton } from '@/components/skeleton';

/** As colunas do funil. Fica na pasta (funil) para não aparecer nas outras telas do CRM. */
export default function Loading() {
  return (
    <div className="flex h-full flex-col gap-4 p-4">
      <LoadingLabel text="Carregando o funil…" />
      <div className="flex items-center gap-3">
        <Skeleton className="h-9 w-44" />
        <Skeleton className="h-9 w-64" />
      </div>
      <div className="flex min-h-0 flex-1 gap-3 overflow-hidden">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="w-64 shrink-0 space-y-2">
            <Skeleton className="h-9 w-full" />
            {Array.from({ length: Math.max(1, 4 - i) }).map((_, j) => (
              <Skeleton key={j} className="h-24 w-full rounded-[5px]" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
