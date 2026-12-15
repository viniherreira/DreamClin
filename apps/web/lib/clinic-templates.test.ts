import { describe, expect, it } from 'vitest';
import { buildBirthdayBody } from '@clinicaiq/whatsapp';
import { clinicParams, clinicTemplateVersion, DEFAULT_QUOTE_TEXT, previewClinicText, readClinicKeys, toClinicTemplate } from './clinic-templates';
import { isStopRequest } from './stop-request';

describe('modelos da clínica', () => {
  it('os textos padrão passam nas regras da Meta', () => {
    const q = toClinicTemplate('QUOTE_SENT', DEFAULT_QUOTE_TEXT);
    expect(q).toMatchObject({ ok: true, varKeys: ['nome', 'clinica', 'valor', 'validade', 'link'] });
    expect(toClinicTemplate('BIRTHDAY', buildBirthdayBody({ patientName: '{nome}', clinicName: '{clinica}' }))).toMatchObject({ ok: true, varKeys: ['nome', 'clinica'] });
  });

  it.each([
    ['QUOTE_SENT', 'Olá, {nome}! Seu orçamento está pronto.', '{link}'],
    ['CAMPAIGN', 'Oi {nome}, veja {link} agora.', 'Variável desconhecida: {link}'],
    ['CAMPAIGN', '{nome}, venha nos visitar.', 'começar nem terminar'],
    ['CAMPAIGN', 'Venha nos visitar, *{nome}*!', 'começar nem terminar'],
    ['CAMPAIGN', 'Oi {nome} {clinica} espera você.', 'entre duas variáveis'],
    ['CAMPAIGN', '   ', 'Escreva'],
    ['CAMPAIGN', `Oi ${'a'.repeat(1100)}`, '1024'],
  ] as const)('%s recusa: %s', (p, texto, motivo) => {
    const r = toClinicTemplate(p, texto);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toContain(motivo);
  });

  it('começa com palavra acentuada antes da variável: aceito', () => {
    expect(toClinicTemplate('CAMPAIGN', 'É com você, {nome}: venha!').ok).toBe(true);
  });

  it('valores sem quebra de linha e nunca vazios', () => {
    expect(clinicParams(['nome', 'clinica', 'valor'], { nome: ' Ana\nMaria ', clinica: '' })).toEqual(['Ana Maria', 'clínica', '-']);
  });

  it('prévia, versão e variáveis do banco', () => {
    expect(previewClinicText('CAMPAIGN', 'Oi, {nome}! Tudo bem?')).toBe('Oi, Ana! Tudo bem?');
    expect(clinicTemplateVersion('CAMPAIGN', 'dc_campanha_12')).toBe(12);
    expect(clinicTemplateVersion('CAMPAIGN', 'dc_lembrete_1')).toBeNull();
    expect(readClinicKeys(['nome'])).toEqual(['nome']);
    expect(readClinicKeys(['hora'])).toBeNull();
  });
});

describe('pedido para não receber', () => {
  it.each(['SAIR', ' sair. ', 'Parar', 'Não quero receber mensagens', 'STOP!'])('%s', (t) => expect(isStopRequest(t)).toBe(true));
  it.each(['vou sair mais cedo', 'não', 'cancelar', '', null, 'quero parar de sentir dor'])('não é: %s', (t) => expect(isStopRequest(t)).toBe(false));
});
