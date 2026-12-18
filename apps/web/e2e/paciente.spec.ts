import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { encrypt, prisma } from '@clinicaiq/db';
import { assertLocalTestDatabase } from '@clinicaiq/db/src/test-db-guard';
import { required } from './support/env';

/**
 * O que o paciente abre sem login: orçamento, questionário e agendamento online.
 * Não precisa do Clerk, por isso roda também no GitHub, com banco descartável.
 * Usa uma clínica própria (`SLUG`), reaproveitada a cada execução.
 */

const SLUG = 'e2e-paciente-sem-login';
const CLINICA = 'Clínica Sem Login E2E';
const PROFISSIONAL = 'Dra. Sem Login E2E';
const DIA = 24 * 60 * 60 * 1000;

let tenantId = '';
let patientId = '';
let numero = 0;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  assertLocalTestDatabase({ DATABASE_URL: process.env.DATABASE_URL, DIRECT_URL: process.env.DIRECT_URL });
  const settings = { onlineBooking: { enabled: true, minAdvanceHours: 1, maxDaysAhead: 30 } };
  const tenant = await prisma.tenant.upsert({
    where: { slug: SLUG },
    update: { settings },
    create: { clerkOrgId: SLUG, name: CLINICA, slug: SLUG, settings },
  });
  tenantId = tenant.id;

  // Cortesia: a clínica pode gravar, sem depender de teste grátis nem de cobrança.
  const fim = new Date('2099-12-31T00:00:00Z');
  await prisma.subscription.upsert({
    where: { tenantId },
    update: { complimentary: true, status: 'ACTIVE', currentPeriodEnd: fim },
    create: { tenantId, tier: 'CLINICA', status: 'ACTIVE', currentPeriodEnd: fim, complimentary: true, complimentaryNote: 'Testes de tela' },
  });

  const paciente = await prisma.patient.upsert({
    where: { tenantId_controlNumber: { tenantId, controlNumber: 9001 } },
    update: {},
    create: {
      tenantId,
      controlNumber: 9001,
      name: 'Marina Sem Login',
      phoneEncrypted: encrypt('11999990002', required('ENCRYPTION_MASTER_KEY'), tenantId),
      lgpdConsentAt: new Date(),
    },
  });
  patientId = paciente.id;

  const prof =
    (await prisma.professional.findFirst({ where: { tenantId, name: PROFISSIONAL } })) ??
    (await prisma.professional.create({ data: { tenantId, name: PROFISSIONAL, active: true } }));
  for (let dayOfWeek = 0; dayOfWeek < 7; dayOfWeek++) {
    await prisma.professionalSchedule.upsert({
      where: { professionalId_dayOfWeek: { professionalId: prof.id, dayOfWeek } },
      update: {},
      create: { professionalId: prof.id, dayOfWeek, startTime: '08:00', endTime: '18:00' },
    });
  }
  const ultimo = await prisma.quote.findFirst({ where: { tenantId }, orderBy: { number: 'desc' }, select: { number: true } });
  numero = ultimo?.number ?? 0;
});

test.afterAll(() => prisma.$disconnect());

async function orcamento(status: 'DRAFT' | 'SENT') {
  const token = randomUUID();
  await prisma.quote.create({
    data: {
      tenantId,
      patientId,
      number: ++numero,
      publicToken: token,
      status,
      sentAt: status === 'SENT' ? new Date() : null,
      subtotal: 350,
      total: 350,
      validUntil: new Date(Date.now() + 30 * DIA),
      items: { create: [{ name: 'Limpeza E2E', unitPrice: 350, quantity: 1, total: 350 }] },
    },
  });
  return token;
}

const situacao = async (token: string) => (await prisma.quote.findUnique({ where: { publicToken: token } }))?.status;

test('orçamento: o paciente vê os itens e aceita', async ({ page }) => {
  const token = await orcamento('SENT');
  await page.goto(`/orcamento/${token}`);
  await expect(page.getByRole('heading', { name: CLINICA })).toBeVisible();
  await expect(page.getByText('Limpeza E2E')).toBeVisible();
  await expect.poll(() => situacao(token)).toBe('VIEWED');

  await page.getByRole('button', { name: 'Aceitar orçamento' }).click();
  await expect(page.getByText('Orçamento aceito!')).toBeVisible();
  expect(await situacao(token)).toBe('ACCEPTED');

  await page.reload();
  await expect(page.getByText('Você aceitou este orçamento')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Aceitar orçamento' })).toHaveCount(0);
});

test('orçamento: o paciente recusa e conta o motivo', async ({ page }) => {
  const token = await orcamento('SENT');
  await page.goto(`/orcamento/${token}`);
  await page.getByRole('button', { name: 'Recusar' }).click();
  await page.getByLabel(/Quer nos contar o motivo/).fill('Vou pensar mais um pouco');
  await page.getByRole('button', { name: 'Confirmar recusa' }).click();
  await expect(page.getByText('Resposta registrada')).toBeVisible();
  expect(await situacao(token)).toBe('REJECTED');
  await page.reload();
  await expect(page.getByText('Vou pensar mais um pouco')).toBeVisible();
});

test('orçamento em rascunho não mostra itens nem valores', async ({ page }) => {
  await page.goto(`/orcamento/${await orcamento('DRAFT')}`);
  await expect(page.getByText('A clínica está ajustando este orçamento')).toBeVisible();
  const html = await page.content();
  expect(html).not.toContain('Limpeza E2E');
  expect(html).not.toContain('350,00');
});

test('questionário: cobra a pergunta obrigatória e grava a resposta', async ({ page }) => {
  const token = randomUUID();
  const questionario = await prisma.questionnaire.create({
    data: {
      tenantId,
      name: 'Antes da consulta',
      health: false,
      questions: [
        { id: 'alergia', label: 'Tem alguma alergia?', type: 'YESNO', options: [], required: true },
        { id: 'queixa', label: 'O que incomoda hoje?', type: 'SHORT_TEXT', options: [], required: false },
      ],
    },
  });
  await prisma.questionnaireRequest.create({
    data: { tenantId, patientId, questionnaireId: questionario.id, token, expiresAt: new Date(Date.now() + DIA) },
  });

  await page.goto(`/questionario/${token}`);
  await page.getByRole('button', { name: 'Enviar respostas' }).click();
  await expect(page.getByText('Responda as perguntas marcadas.')).toBeVisible();

  await page.getByLabel('Não', { exact: true }).check();
  await page.getByLabel(/O que incomoda hoje/).fill('Dor no dente de trás');
  await page.getByRole('button', { name: 'Enviar respostas' }).click();
  await expect(page.getByText('Respostas enviadas. Obrigado!')).toBeVisible();

  const salvo = await prisma.questionnaireRequest.findUniqueOrThrow({ where: { token } });
  expect(salvo.answeredAt).not.toBeNull();
  expect(JSON.stringify(salvo.answers)).toContain('Dor no dente de trás');
});

test('agendamento online: o paciente marca um horário e ele sai da lista', async ({ page }) => {
  // Telefone novo a cada vez: há limite de pedidos por telefone.
  const fone = `119${String(Date.now()).slice(-8)}`;
  const horarios = page.getByRole('radiogroup', { name: /Qual horário/ }).getByRole('radio');
  const escolheDia = async () => {
    await page.goto(`/agendar/${SLUG}`);
    await expect(page.getByRole('heading', { name: 'Agende seu horário' })).toBeVisible();
    // Semana que vem: longe da antecedência mínima. Feriado não tem horário (Natal, Ano-Novo,
    // Carnaval): fica com o primeiro dia que tiver.
    await page.getByRole('button', { name: 'Próximos dias' }).click();
    for (const dia of await page.getByRole('radiogroup', { name: /Qual dia/ }).getByRole('radio').all()) {
      await dia.click();
      await expect(horarios.first().or(page.getByText('Não há horários livres neste dia'))).toBeVisible();
      if (await horarios.count()) return;
    }
    throw new Error('Nenhum dia da semana que vem tem horário livre.');
  };

  await escolheDia();
  const hora = (await horarios.first().innerText()).trim();
  await horarios.first().click();
  await page.getByLabel('Nome completo').fill('Joana Agenda Online');
  await page.getByLabel('WhatsApp com DDD').fill(fone);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Confirmar agendamento' }).click();
  await expect(page.getByRole('heading', { name: 'Horário marcado!' })).toBeVisible();

  await escolheDia();
  await expect(horarios.first()).toBeVisible();
  await expect(horarios.filter({ hasText: hora })).toHaveCount(0);
});

test('link de indicação: leva ao agendamento com quem indicou, e abrir não grava nada', async ({ page }) => {
  const token = randomUUID().replace(/-/g, '').padEnd(43, 'x');
  await prisma.patient.update({ where: { id: patientId }, data: { referralToken: token } });
  const antes = await prisma.referral.count({ where: { tenantId } });
  await page.goto(`/indicacao/${token}`);
  await expect(page).toHaveURL(new RegExp(`/agendar/${SLUG}\\?indicacao=`));
  await expect(page.getByText('Você veio por indicação de Marina')).toBeVisible();
  expect(await prisma.referral.count({ where: { tenantId } })).toBe(antes);
});

test('link inventado não abre nada, e o sistema pede login', async ({ page }) => {
  for (const caminho of [`/orcamento/${randomUUID()}`, `/questionario/${randomUUID()}`, `/indicacao/${'x'.repeat(43)}`, '/agendar/clinica-que-nao-existe']) {
    expect((await page.goto(caminho))?.status(), caminho).toBe(404);
  }
  for (const caminho of ['/dashboard', '/pacientes', '/financeiro', '/crm']) {
    const r = await page.request.get(caminho, { maxRedirects: 0 });
    expect([307, 404], caminho).toContain(r.status());
    if (r.status() === 307) expect(r.headers().location, caminho).toContain('sign-in');
  }
});
