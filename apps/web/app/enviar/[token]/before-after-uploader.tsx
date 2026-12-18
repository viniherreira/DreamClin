'use client';

import { AngleTiles } from '@/components/angle-tiles';
import { directUpload } from '@/components/direct-upload';
import { finishPhoneUpload, startPhoneUpload } from './actions';

/** Fotos do antes e depois pelo celular: escolher o ângulo, enquadrar e enviar. */
export function BeforeAfterUploader({ token }: { token: string }) {
  return (
    <div className="space-y-4">
      <AngleTiles
        onFile={async (angle, angleLabel, file) => {
          const r = await directUpload(
            file,
            (m) => startPhoneUpload(token, m),
            (m) => finishPhoneUpload(token, { ...m, angle, angleLabel }),
          );
          return r.ok ? null : r.message;
        }}
      />
      <p className="text-center text-xs text-muted-foreground">As fotos vão direto para o prontuário na clínica. Este link vale por 15 minutos.</p>
    </div>
  );
}
