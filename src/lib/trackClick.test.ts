import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getOrCreateSessionId, captureUtmParams, trackClick } from './trackClick';

describe('trackClick helper', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('persiste o mesmo session_id na aba via sessionStorage', () => {
    const first = getOrCreateSessionId();
    const second = getOrCreateSessionId();
    expect(first).toBeTruthy();
    expect(second).toBe(first);
  });

  it('captura e persiste parâmetros UTM da URL', () => {
    const originalUrl = window.location.href;
    window.history.replaceState({}, '', '/criar-loja?utm_source=instagram&utm_medium=bio&utm_campaign=lancamento&utm_content=cta1');

    const utms = captureUtmParams();
    expect(utms).toEqual({
      utm_source: 'instagram',
      utm_medium: 'bio',
      utm_campaign: 'lancamento',
      utm_content: 'cta1',
    });

    // Mesmo após limpar a query da URL, mantém o cache da sessão
    window.history.replaceState({}, '', '/criar-loja');
    const cachedUtms = captureUtmParams();
    expect(cachedUtms.utm_source).toBe('instagram');

    window.history.replaceState({}, '', originalUrl);
  });

  it('não lança erro quando trackClick é chamado', () => {
    expect(() =>
      trackClick({
        evento: 'page_view_criar_loja',
        rotulo: 'Entrada na página',
        plano: 'pro',
      })
    ).not.toThrow();
  });
});
