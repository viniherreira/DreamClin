export { prisma, getTenantClient } from './client';
export type { TenantPrismaClient } from './client';
export { encrypt, decrypt, hashForTenant, hashesForTenant, keyVersionOf, currentKeyVersion } from './encryption';
export { LEITURAS_DO_ASSISTENTE, guardarLigacao, desligarLigacao, criarAssistente, ligarClinica } from './flow-link';
export * from '@prisma/client';
