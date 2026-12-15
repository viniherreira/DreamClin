import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * Trava do isolamento entre clínicas.
 *
 * Com o `prisma` cru, esquecer o `tenantId` numa consulta mostra dado de uma
 * clínica para outra. Este teste lê todo o código do app e conta, por arquivo,
 * as consultas do `prisma` cru a tabelas de clínica em que `tenantId` não
 * aparece. As que já existiam foram conferidas uma a uma em 14/12/2026 (o id
 * veio de uma busca filtrada, é link público com senha própria, webhook, painel
 * do dono ou rotina geral) e estão em CONFERIDAS.
 *
 * Falhou? O jeito certo é usar `getTenantClient(tenantId)` ou pôr `tenantId` no
 * `where`. Só aumente o número aqui se a consulta for mesmo geral, e explique no
 * código por quê.
 */

const RAIZ = resolve(__dirname, '..');
const PASTAS = ['app', 'components', 'crm', 'fin', 'lib'];

const CONFERIDAS: Record<string, number> = {
  'app/(app)/agenda/actions.ts': 2,
  'app/(app)/configuracoes/team-actions.ts': 3,
  'app/(app)/configuracoes/agenda-config-actions.ts': 1,
  'app/(app)/configuracoes/unit-actions.ts': 2,
  'app/(app)/crm-indisponivel/page.tsx': 1,
  'app/(app)/pacientes/[id]/actions.ts': 2,
  'app/(app)/pacientes/[id]/docs-actions.ts': 1,
  'app/(app)/planos/actions.ts': 2,
  'app/(crm)/crm/configuracoes/page.tsx': 1,
  'app/(crm)/crm/conversas/actions.ts': 1,
  'app/admin/clinicas/[id]/actions.ts': 3,
  'app/admin/layout.tsx': 1,
  'app/api/webhooks/asaas/route.ts': 3,
  'app/assinar/[token]/actions.ts': 6,
  'app/assinar/[token]/pdf/route.ts': 1,
  'app/enviar/[token]/actions.ts': 3,
  'app/onboarding/actions.ts': 4,
  'app/orcamento/[token]/actions.ts': 4,
  'app/questionario/[token]/actions.ts': 5,
  'components/app-shell.tsx': 1,
  'crm/addon.ts': 4,
  'crm/bot.ts': 2,
  'crm/broadcasts.ts': 2,
  'crm/cloud-send.ts': 1,
  'crm/guard.ts': 1,
  'crm/no-channel.ts': 1,
  'crm/stage-automations.ts': 2,
  'crm/team.ts': 1,
  'fin/appointments.ts': 2,
  'fin/cash.ts': 3,
  'fin/commission.ts': 3,
  'fin/quotes.ts': 1,
  'fin/reconcile.ts': 1,
  'fin/renegotiation.ts': 1,
  'fin/reverse.ts': 2,
  'fin/settle.ts': 2,
  'fin/titles.ts': 3,
  'fin/transfers.ts': 2,
  'lib/agenda-templates-sync.ts': 1,
  'lib/clerk-relink.ts': 1,
  'lib/cloud-account-admin.ts': 1,
  'lib/cloud-account.ts': 2,
  'lib/complimentary.ts': 3,
  'lib/owns.ts': 5,
  'lib/patient-lgpd.ts': 11,
  'lib/patient-timeline.ts': 5,
  'lib/period-charge.ts': 11,
  'lib/plan-change.ts': 12,
  'lib/platform-stats-server.ts': 1,
  'lib/subscription-sync.ts': 2,
  'lib/whatsapp.ts': 3,
};

/** Tabelas com a coluna `tenantId`, lidas do schema, como aparecem no cliente (`prisma.quote`). */
const tabelas = new Set(
  [...readFileSync(resolve(RAIZ, '../../packages/db/prisma/schema.prisma'), 'utf8').matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)]
    .filter((m) => /^\s+tenantId\s/m.test(m[2]))
    .map((m) => m[1][0].toLowerCase() + m[1].slice(1)),
);

const OPERACAO = /^(find|update|delete|count|aggregate|groupBy|upsert|create)/;

/** O `tx` de `getTenantClient(...).$transaction` já filtra sozinho; o do `prisma` cru, não. */
function txFiltrado(no: ts.Node): boolean {
  for (let n: ts.Node | undefined = no.parent; n; n = n.parent) {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === '$transaction') {
      return n.expression.expression.getText() !== 'prisma';
    }
  }
  return false;
}

export function semClinica(nome: string, codigo: string): number[] {
  const fonte = ts.createSourceFile(nome, codigo, ts.ScriptTarget.Latest, true, nome.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const linhas: number[] = [];
  const visitar = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ts.isPropertyAccessExpression(n.expression.expression)) {
      const tabela = n.expression.expression;
      const quem = tabela.expression.getText();
      if (
        OPERACAO.test(n.expression.name.text) &&
        tabelas.has(tabela.name.text) &&
        (quem === 'prisma' || (quem === 'tx' && !txFiltrado(n))) &&
        !/\btenantId\b/.test(n.arguments.map((a) => a.getText()).join(' '))
      ) {
        linhas.push(fonte.getLineAndCharacterOfPosition(n.getStart()).line + 1);
      }
    }
    ts.forEachChild(n, visitar);
  };
  visitar(fonte);
  return linhas;
}

function arquivos(pasta: string): string[] {
  return readdirSync(resolve(RAIZ, pasta), { withFileTypes: true }).flatMap((f) => {
    const caminho = `${pasta}/${f.name}`;
    if (f.isDirectory()) return arquivos(caminho);
    return /\.tsx?$/.test(f.name) && !/\.test\.tsx?$/.test(f.name) ? [caminho] : [];
  });
}

describe('consultas ao banco separadas por clínica', () => {
  it('a conferência enxerga a consulta sem clínica e aceita a que filtra', () => {
    expect(semClinica('a.ts', `prisma.patient.findMany({ where: { name: 'x' } })`)).toEqual([1]);
    expect(semClinica('a.ts', `prisma.patient.findMany()`)).toEqual([1]);
    expect(semClinica('a.ts', `prisma.$transaction(async (tx) => { await tx.quote.update({ where: { id } }) })`)).toEqual([1]);
    expect(semClinica('a.ts', `prisma.patient.findMany({ where: { tenantId, name: 'x' } })`)).toEqual([]);
    expect(semClinica('a.ts', `db.$transaction(async (tx) => { await tx.quote.update({ where: { id } }) })`)).toEqual([]);
    expect(semClinica('a.ts', `db.patient.findMany()`)).toEqual([]);
    expect(semClinica('a.ts', `prisma.plan.findMany()`)).toEqual([]);
  });

  it('nenhuma consulta nova sem clínica', () => {
    const novas: string[] = [];
    for (const arquivo of PASTAS.flatMap(arquivos)) {
      const linhas = semClinica(arquivo, readFileSync(join(RAIZ, arquivo), 'utf8'));
      if (linhas.length > (CONFERIDAS[arquivo] ?? 0)) novas.push(`${arquivo}: ${linhas.length} (conferidas: ${CONFERIDAS[arquivo] ?? 0}), linhas ${linhas.join(', ')}`);
    }
    expect(novas).toEqual([]);
  }, 60_000);
});
