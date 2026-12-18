'use client';

import { createContext, useContext, useMemo } from 'react';
import { hasFeature, term, type Segment, type SegmentFeature, type SegmentTerm } from '@/lib/segment';

const SegmentContext = createContext<Segment>('ODONTOLOGIA');

/** O tipo da clínica para as telas do navegador. Vem da moldura (`AppShell`), que já leu do banco. */
export function SegmentProvider({ segment, children }: { segment: Segment; children: React.ReactNode }) {
  return <SegmentContext.Provider value={segment}>{children}</SegmentContext.Provider>;
}

/** `has('odontograma')` diz se a função existe; `t('item_local')` dá o texto do tipo da clínica. */
export function useSegment() {
  const segment = useContext(SegmentContext);
  return useMemo(
    () => ({
      segment,
      has: (feature: SegmentFeature) => hasFeature(segment, feature),
      t: (key: SegmentTerm) => term(segment, key),
    }),
    [segment],
  );
}
