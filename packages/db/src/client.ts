import { Prisma, PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient | undefined };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;

// Modelos sem tenantId que passam direto pelo cliente da clínica (comportamento de sempre).
const MODELS_WITHOUT_TENANT = new Set(['Tenant', 'ProfessionalSchedule']);

// Todos os modelos sem coluna tenantId, lidos do schema gerado. A lista fixa é
// só reserva caso o dmmf não venha no cliente.
const NO_TENANT_FIELD: ReadonlySet<string> = (() => {
  try {
    const models = Prisma.dmmf?.datamodel?.models;
    if (models?.length) {
      return new Set(models.filter((m) => !m.fields.some((f) => f.name === 'tenantId')).map((m) => m.name));
    }
  } catch {
    // cai na lista fixa
  }
  return new Set(['Tenant', 'ProfessionalSchedule', 'QuoteItem', 'Plan', 'RateLimit']);
})();

/**
 * Diz se o modelo recebe o filtro de tenant. Modelo sem tenantId que não está
 * na lista de passagem é erro: injetar tenantId faria o Prisma falhar com uma
 * mensagem confusa, e deixar passar sem filtro seria vazamento.
 */
export function tenantScoped(model: string): boolean {
  if (MODELS_WITHOUT_TENANT.has(model)) return false;
  if (NO_TENANT_FIELD.has(model)) {
    throw new Error(
      `getTenantClient: "${model}" não tem tenantId; use o prisma cru e filtre pela clínica através da relação (ex.: quote: { tenantId }).`,
    );
  }
  return true;
}

export function getTenantClient(tenantId: string) {
  return prisma.$extends({
    query: {
      $allModels: {
        async findMany({ model, args, query }: { model: string; args: any; query: any }) {
          if (tenantScoped(model)) {
            args.where = { ...args.where, tenantId };
          }
          return query(args);
        },
        async findFirst({ model, args, query }: { model: string; args: any; query: any }) {
          if (tenantScoped(model)) {
            args.where = { ...args.where, tenantId };
          }
          return query(args);
        },
        async findUnique({ model, args, query }: { model: string; args: any; query: any }) {
          const scoped = tenantScoped(model);
          const result = await query(args);
          if (!scoped || result == null) return result;
          // findUnique's where only accepts unique fields, so tenantId can't be
          // injected — we verify ownership on the returned row instead. If a
          // restrictive `select` stripped tenantId we cannot verify, so fail
          // closed rather than risk leaking another tenant's record.
          if (!('tenantId' in result)) {
            throw new Error(
              `getTenantClient: findUnique on "${model}" must select tenantId so ownership can be verified.`,
            );
          }
          return result.tenantId === tenantId ? result : null;
        },
        // `findUniqueOrThrow` e `findFirstOrThrow` não estão nesta lista por
        // acidente: a extensão só intercepta o que declara, e o que ela não
        // intercepta passa sem filtro de tenant. Nenhum dos dois está em uso
        // hoje — recusar agora garante que o primeiro uso apareça como erro no
        // desenvolvimento, e não como vazamento em produção.
        async findUniqueOrThrow({ model }: { model: string }) {
          throw new Error(
            `getTenantClient: findUniqueOrThrow em "${model}" não é filtrado por tenant; use findUnique e trate o null.`,
          );
        },
        async findFirstOrThrow({ model }: { model: string }) {
          throw new Error(
            `getTenantClient: findFirstOrThrow em "${model}" não é filtrado por tenant; use findFirst e trate o null.`,
          );
        },
        async upsert({ model, args, query }: { model: string; args: any; query: any }) {
          if (tenantScoped(model)) {
            // upsert's where is a unique selector we can't constrain by tenant,
            // so a cross-tenant unique-key collision could touch another tenant's
            // row. Do upserts on the raw client behind an explicit ownership check.
            throw new Error(
              `getTenantClient: upsert on "${model}" is not tenant-safe; use raw prisma with an explicit tenant guard.`,
            );
          }
          return query(args);
        },
        async groupBy({ model, args, query }: { model: string; args: any; query: any }) {
          if (tenantScoped(model)) {
            args.where = { ...args.where, tenantId };
          }
          return query(args);
        },
        async create({ model, args, query }: { model: string; args: any; query: any }) {
          if (tenantScoped(model)) {
            args.data.tenantId = tenantId;
          }
          return query(args);
        },
        async createMany({ model, args, query }: { model: string; args: any; query: any }) {
          if (tenantScoped(model)) {
            const data = Array.isArray(args.data) ? args.data : [args.data];
            args.data = data.map((d: Record<string, unknown>) => ({ ...d, tenantId }));
          }
          return query(args);
        },
        async update({ model, args, query }: { model: string; args: any; query: any }) {
          if (tenantScoped(model)) {
            args.where = { ...args.where, tenantId };
          }
          return query(args);
        },
        async updateMany({ model, args, query }: { model: string; args: any; query: any }) {
          if (tenantScoped(model)) {
            args.where = { ...args.where, tenantId };
          }
          return query(args);
        },
        async delete({ model, args, query }: { model: string; args: any; query: any }) {
          if (tenantScoped(model)) {
            args.where = { ...args.where, tenantId };
          }
          return query(args);
        },
        async deleteMany({ model, args, query }: { model: string; args: any; query: any }) {
          if (tenantScoped(model)) {
            args.where = { ...args.where, tenantId };
          }
          return query(args);
        },
        async count({ model, args, query }: { model: string; args: any; query: any }) {
          if (tenantScoped(model)) {
            args.where = { ...args.where, tenantId };
          }
          return query(args);
        },
        async aggregate({ model, args, query }: { model: string; args: any; query: any }) {
          if (tenantScoped(model)) {
            args.where = { ...args.where, tenantId };
          }
          return query(args);
        },
      },
    },
  });
}

export type TenantPrismaClient = ReturnType<typeof getTenantClient>;
