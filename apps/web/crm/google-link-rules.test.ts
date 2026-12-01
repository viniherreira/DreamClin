import { describe, expect, it } from 'vitest';
import { clickCode, codeInText, googleMessage, isAdClick, readClickParams, saysGoogle, whatsappUrl } from './google-link-rules';

describe('link de WhatsApp do Google', () => {
  it('o código tem 5 letras sem as que se confundem', () => {
    const c = clickCode(new Uint8Array([0, 1, 2, 30, 31]));
    expect(c).toHaveLength(5);
    expect(c).not.toMatch(/[01OIL]/);
  });

  it('a mensagem pronta leva o código e o código volta da mensagem', () => {
    const msg = googleMessage('7K2PQ');
    expect(msg).toContain('G-7K2PQ');
    expect(codeInText(msg)).toBe('7K2PQ');
    expect(codeInText('oi, g-7k2pq aqui')).toBe('7K2PQ');
    expect(saysGoogle(msg)).toBe(true);
  });

  it('não confunde palavras com o código', () => {
    expect(codeInText('GRANDE desconto')).toBeNull();
    expect(codeInText('quero G-7K2PQX')).toBeNull();
    expect(codeInText('ABCG-7K2PQ')).toBeNull();
    expect(codeInText('código G-70000')).toBeNull(); // 0 não existe no código
  });

  it('"vim pelo Google" marca a origem mesmo sem código', () => {
    expect(saysGoogle('Oi! Vim pelo Google')).toBe(true);
    expect(saysGoogle(googleMessage(null))).toBe(true);
    expect(saysGoogle('Procurei no google maps')).toBe(true);
    expect(saysGoogle('Quero um implante')).toBe(false);
    expect(saysGoogle('googlei vocês')).toBe(false);
  });

  it('lê o clique do Google no link', () => {
    expect(readClickParams({ gclid: 'Cj0KCQiA-abc_123', campanha: '23456789012', anuncio: '700000000001' })).toEqual({
      gclid: 'Cj0KCQiA-abc_123',
      campaignId: '23456789012',
      adId: '700000000001',
    });
    expect(readClickParams({ c: '123', a: '456' })).toEqual({ gclid: null, campaignId: '123', adId: '456' });
    // Valor que o Google não trocou ({campaignid}) ou lixo: fica de fora.
    expect(readClickParams({ campanha: '{campaignid}', gclid: '<script>' })).toEqual({ gclid: null, campaignId: null, adId: null });
    expect(isAdClick(readClickParams({}))).toBe(false);
    expect(isAdClick(readClickParams({ gclid: 'Cj0KCQiAabcdef' }))).toBe(true);
  });

  it('monta o link do WhatsApp com o número da clínica', () => {
    expect(whatsappUrl('+55 11 98765-4321', 'Olá!')).toBe('https://wa.me/5511987654321?text=Ol%C3%A1!');
    expect(whatsappUrl('(11) 98765-4321', 'oi')).toBe('https://wa.me/5511987654321?text=oi');
    expect(whatsappUrl(null, 'oi')).toBeNull();
    expect(whatsappUrl('123', 'oi')).toBeNull();
  });
});
