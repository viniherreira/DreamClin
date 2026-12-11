import 'server-only';

import { cache } from 'react';
import { prisma } from '@clinicaiq/db';

/**
 * A linha da assinatura da clínica, lida uma vez por requisição e dividida
 * entre o acesso, os módulos e as bandeiras (a moldura perguntava a mesma
 * coisa em quatro consultas). Pode rejeitar: cada um trata a falha como já
 * tratava antes.
 */
export const tenantSubscriptionRow = cache(async (tenantId: string) =>
  prisma.subscription.findUnique({
    where: { tenantId },
    select: {
      status: true,
      trialEndsAt: true,
      currentPeriodEnd: true,
      graceEndsAt: true,
      cancelledAt: true,
      complimentary: true,
      asaasSubscriptionId: true,
      clinicEnabled: true,
      crmEnabled: true,
    },
  }),
);
