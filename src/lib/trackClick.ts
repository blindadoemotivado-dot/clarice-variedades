import { supabase, isSupabaseConfigured } from '@/lib/supabase';

export interface TrackClickParams {
  evento: string;
  rotulo: string;
  plano?: string | null;
  rota?: string;
  metadata?: Record<string, unknown>;
}

export interface UtmParams {
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
}

const SESSION_ID_KEY = 'clarice:funnel_session_id';
const UTM_STORAGE_KEY = 'clarice:funnel_utms';

function generateSessionId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // fallback below
  }
  return `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Gera e persiste um session_id único por aba no sessionStorage.
 */
export function getOrCreateSessionId(): string {
  if (typeof window === 'undefined') return 'ssr';
  try {
    const existing = window.sessionStorage.getItem(SESSION_ID_KEY);
    if (existing) return existing;
    const nextId = generateSessionId();
    window.sessionStorage.setItem(SESSION_ID_KEY, nextId);
    return nextId;
  } catch {
    return generateSessionId();
  }
}

/**
 * Captura parâmetros UTM da URL na entrada da página e mantém em sessionStorage.
 */
export function captureUtmParams(): UtmParams {
  const empty: UtmParams = {
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    utm_content: null,
  };
  if (typeof window === 'undefined') return empty;

  try {
    const params = new URLSearchParams(window.location.search);
    const fromUrl: UtmParams = {
      utm_source: params.get('utm_source')?.trim() || null,
      utm_medium: params.get('utm_medium')?.trim() || null,
      utm_campaign: params.get('utm_campaign')?.trim() || null,
      utm_content: params.get('utm_content')?.trim() || null,
    };

    const hasUrlUtm = Boolean(
      fromUrl.utm_source || fromUrl.utm_medium || fromUrl.utm_campaign || fromUrl.utm_content
    );

    if (hasUrlUtm) {
      window.sessionStorage.setItem(UTM_STORAGE_KEY, JSON.stringify(fromUrl));
      return fromUrl;
    }

    const cached = window.sessionStorage.getItem(UTM_STORAGE_KEY);
    if (cached) {
      const parsed = JSON.parse(cached) as Partial<UtmParams>;
      return {
        utm_source: parsed.utm_source || null,
        utm_medium: parsed.utm_medium || null,
        utm_campaign: parsed.utm_campaign || null,
        utm_content: parsed.utm_content || null,
      };
    }
  } catch {
    // silent fallback
  }

  return empty;
}

/**
 * Rastreia cliques e etapas do funil de forma não bloqueante (Android-first).
 * Prioriza navigator.sendBeacon com keepalive fallback e nunca lança exceções.
 */
export function trackClick({
  evento,
  rotulo,
  plano = null,
  rota,
  metadata = {},
}: TrackClickParams): void {
  if (typeof window === 'undefined') return;

  try {
    const utms = captureUtmParams();
    const payload = {
      rota: rota || window.location.pathname || '/criar-loja',
      evento,
      rotulo,
      plano: plano || null,
      utm_source: utms.utm_source,
      utm_medium: utms.utm_medium,
      utm_campaign: utms.utm_campaign,
      utm_content: utms.utm_content,
      session_id: getOrCreateSessionId(),
      device_width: Math.max(0, Math.round(window.innerWidth || 0)),
      metadata: metadata || {},
    };

    if (!isSupabaseConfigured) return;

    const supabaseUrl =
      import.meta.env.VITE_SUPABASE_URL || 'https://tuxvpzeciwxgxhmcrprt.supabase.co';
    const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.sendBeacon === 'function' &&
      supabaseUrl &&
      supabaseAnonKey
    ) {
      const beaconUrl = `${supabaseUrl}/rest/v1/eventos_clique?apikey=${encodeURIComponent(
        supabaseAnonKey
      )}`;
      const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
      const sent = navigator.sendBeacon(beaconUrl, blob);
      if (sent) return;
    }

    if (typeof fetch === 'function' && supabaseUrl && supabaseAnonKey) {
      void fetch(`${supabaseUrl}/rest/v1/eventos_clique`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${supabaseAnonKey}`,
          Prefer: 'return=minimal',
        },
        body: JSON.stringify(payload),
        keepalive: true,
      }).catch(() => {});
      return;
    }

    void Promise.resolve(supabase.from('eventos_clique').insert(payload)).catch(() => {});
  } catch {
    // Nunca quebra clique ou navegação
  }
}
