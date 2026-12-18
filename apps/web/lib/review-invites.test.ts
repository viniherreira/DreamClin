import { describe, expect, it } from 'vitest';
import { DEFAULT_REVIEW_TEXT, toClinicTemplate } from './clinic-templates';
import { checkReviewLink, inviteStatus, monthsBefore, reviewBlock, reviewReport, type ReviewFacts } from './review-invites';

const agora = new Date('2026-12-18T15:00:00Z');
const ok: ReviewFacts = { status: 'ATTENDED', hasLink: true, optedOut: false, patientActive: true, lastInviteAt: null };

describe('link do Google', () => {
  it('aceita os endereços do Google e põe o https', () => {
    expect(checkReviewLink(' g.page/r/Abc123/review ')).toEqual({ ok: true, url: 'https://g.page/r/Abc123/review' });
    expect(checkReviewLink('http://search.google.com/local/writereview?placeid=XYZ')).toEqual({ ok: true, url: 'https://search.google.com/local/writereview?placeid=XYZ' });
    expect(checkReviewLink('https://maps.app.goo.gl/abc').ok).toBe(true);
  });

  it('vazio é "sem link"', () => {
    expect(checkReviewLink('  ')).toEqual({ ok: true, url: null });
  });

  it('recusa o que não é do Google', () => {
    for (const ruim of ['https://exemplo.com', 'https://google.com.golpe.com/x', 'https://notgoogle.com', 'https://google.com@golpe.com/', 'javascript:alert(1)', 'uma frase qualquer', `https://google.com/${'a'.repeat(500)}`]) {
      expect(checkReviewLink(ruim).ok, ruim).toBe(false);
    }
  });
});

describe('quem pode receber o convite', () => {
  it('só quem compareceu', () => {
    expect(reviewBlock(ok, 6, agora)).toBeNull();
    for (const status of ['MISSED', 'CANCELLED', 'SCHEDULED', 'CONFIRMED', 'RESCHEDULED']) expect(reviewBlock({ ...ok, status }, 6, agora)).toBe('NOT_ATTENDED');
  });

  it('nunca quem pediu para não receber, nem paciente inativo, nem sem link', () => {
    expect(reviewBlock({ ...ok, optedOut: true }, 6, agora)).toBe('OPTED_OUT');
    expect(reviewBlock({ ...ok, patientActive: false }, 6, agora)).toBe('INACTIVE');
    expect(reviewBlock({ ...ok, hasLink: false }, 6, agora)).toBe('NO_LINK');
  });

  it('no máximo um a cada N meses', () => {
    expect(reviewBlock({ ...ok, lastInviteAt: new Date('2026-07-01T12:00:00Z') }, 6, agora)).toBe('TOO_SOON');
    expect(reviewBlock({ ...ok, lastInviteAt: new Date('2026-06-18T15:00:00Z') }, 6, agora)).toBeNull();
    expect(reviewBlock({ ...ok, lastInviteAt: new Date('2026-07-01T12:00:00Z') }, 3, agora)).toBeNull();
  });

  it('conta os meses sem pular', () => {
    expect(monthsBefore(new Date('2026-08-31T10:00:00Z'), 6).toISOString()).toBe('2026-02-28T10:00:00.000Z');
    expect(monthsBefore(new Date('2026-01-15T10:00:00Z'), 1).toISOString()).toBe('2025-12-15T10:00:00.000Z');
  });
});

describe('relatório e texto', () => {
  it('lido conta como entregue, e o que falhou não conta como enviado', () => {
    expect(reviewReport(['SENT', 'DELIVERED', 'READ', 'READ', 'FAILED'])).toEqual({ sent: 4, delivered: 3, read: 2, failed: 1, readPercent: 50 });
    expect(reviewReport([])).toEqual({ sent: 0, delivered: 0, read: 0, failed: 0, readPercent: 0 });
  });

  it('a situação vem da mensagem; sem ela, do aceite da Meta', () => {
    expect(inviteStatus(false, 'READ')).toBe('FAILED');
    expect(inviteStatus(true, null)).toBe('SENT');
    expect(inviteStatus(true, 'PENDING')).toBe('SENT');
    expect(inviteStatus(true, 'READ')).toBe('READ');
  });

  it('o texto de fábrica passa nas regras, e sem o link não passa', () => {
    expect(toClinicTemplate('REVIEW', DEFAULT_REVIEW_TEXT)).toMatchObject({ ok: true, varKeys: ['nome', 'clinica', 'link'] });
    expect(toClinicTemplate('REVIEW', 'Olá, {nome}! Avalie a {clinica} no Google, por favor. Obrigado.').ok).toBe(false);
    expect(DEFAULT_REVIEW_TEXT).not.toMatch(/—|SAIR/);
  });
});
