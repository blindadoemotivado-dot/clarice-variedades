import { useEffect, useState } from 'react';
import { DEFAULT_CLARICE_STORE, type LojaAfiliado } from '@/types/tenant';
import { resolvePublicStore } from '@/services/tenantService';

export const MERCHANT_STORE_SLUG_KEY = 'fcia_merchant_store_slug';

export function getSavedMerchantStoreSlug(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const raw = localStorage.getItem(MERCHANT_STORE_SLUG_KEY)?.trim().toLowerCase();
    return raw || undefined;
  } catch {
    return undefined;
  }
}

function getExplicitUrlSlug(preferredSlug?: string): string | undefined {
  const fromProp = preferredSlug?.trim().toLowerCase();
  if (fromProp) return fromProp;
  if (typeof window === 'undefined') return undefined;
  const fromQuery = new URLSearchParams(window.location.search).get('loja')?.trim().toLowerCase();
  return fromQuery || undefined;
}

export function useTenant(preferredSlug?: string) {
  const [notFound, setNotFound] = useState(false);
  const [store, setStore] = useState<LojaAfiliado>(() => {
    const slug = getExplicitUrlSlug(preferredSlug) || getSavedMerchantStoreSlug();

    if (slug && slug !== 'clarice') {
      return {
        ...DEFAULT_CLARICE_STORE,
        id: `tenant-${slug}`,
        slug: slug,
        nomeLoja: slug === 'loja-demo' ? 'Achadinhos Demo FCIA' : '',
        subtitulo: '',
        corPrimaria: '#0F172A',
        corDestaque: slug === 'loja-demo' ? '#10B981' : '#FFE600',
        logoUrl: undefined,
        heroMascoteUrl: undefined,
        whatsappVipUrl: '',
        instagramUrl: '',
        plano: 'pro',
        statusAssinatura: 'ativo',
      };
    }
    return DEFAULT_CLARICE_STORE;
  });

  const [loading, setLoading] = useState<boolean>(() => {
    const slug = getExplicitUrlSlug(preferredSlug) || getSavedMerchantStoreSlug();
    return Boolean(slug && slug !== 'clarice');
  });

  useEffect(() => {
    let active = true;

    async function resolveTenant() {
      // 1. Priorizar sempre parâmetro explícito ou ?loja=<slug>
      // 2. Se não houver na URL, usar loja salva do lojista no dispositivo (PWA)
      const targetSlug = getExplicitUrlSlug(preferredSlug) || getSavedMerchantStoreSlug();

      if (targetSlug) {
        return await resolvePublicStore({ slug: targetSlug });
      }

      if (typeof window === 'undefined') {
        return { store: DEFAULT_CLARICE_STORE, notFound: false };
      }

      const hostname = window.location.hostname.toLowerCase();
      const isInternalDomain =
        hostname === 'localhost' ||
        hostname === '127.0.0.1' ||
        hostname.endsWith('.vercel.app') ||
        hostname.includes('lovableproject.com');

      return await resolvePublicStore({
        domain: !isInternalDomain ? hostname : undefined,
      });
    }

    setNotFound(false);
    resolveTenant()
      .then((resolved) => {
        if (active) {
          if (resolved.notFound || !resolved.store) {
            setNotFound(true);
            setLoading(false);
          } else {
            setNotFound(false);
            setStore(resolved.store);
            setLoading(false);
          }
        }
      })
      .catch(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [preferredSlug]);

  // Trava de Assinatura:
  // Se for a loja oficial 'clarice', nunca é bloqueada.
  // Se for lojista assinante, bloqueia se status for inadimplente/suspenso
  // OU se vencimento_em estiver vencido há mais de 3 dias de tolerância.
  const isSuspended = (() => {
    if (store.slug === 'clarice') return false;

    if (store.statusAssinatura === 'inadimplente' || store.statusAssinatura === 'suspenso') {
      return true;
    }

    if (store.vencimentoEm) {
      const dueDate = new Date(store.vencimentoEm).getTime();
      const gracePeriodMs = 3 * 24 * 60 * 60 * 1000; // 3 dias de tolerância
      if (!isNaN(dueDate) && dueDate + gracePeriodMs < Date.now()) {
        return true;
      }
    }

    return false;
  })();

  return {
    store,
    loading,
    isSuspended,
    notFound,
  };
}
