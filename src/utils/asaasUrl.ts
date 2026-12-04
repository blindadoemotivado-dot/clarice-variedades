/**
 * Valida se uma URL de cobrança do Asaas é real (retornada pela API do Asaas)
 * e não uma URL sintética/simulada de fallback (ex.: asaas.com/c/slug-123456).
 */
export function isValidAsaasInvoiceUrl(url?: string | null, storeSlug?: string | null): boolean {
  const trimmed = String(url || '').trim();
  if (!trimmed) return false;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;

    const host = parsed.hostname.toLowerCase();
    const isAsaasHost =
      host === 'asaas.com' ||
      host === 'www.asaas.com' ||
      host === 'sandbox.asaas.com';
    if (!isAsaasHost) return false;

    const pathname = parsed.pathname.toLowerCase();
    if (
      pathname.includes('/c/mock-') ||
      pathname.includes('/c/sub_') ||
      pathname.includes('fallback')
    ) {
      return false;
    }

    // Rejeita padrão sintético antigo: /c/<slug> ou /c/<slug>-<6digitos>
    const cleanSlug = String(storeSlug || '').trim().toLowerCase();
    if (cleanSlug) {
      if (pathname === `/c/${cleanSlug}` || new RegExp(`^/c/${cleanSlug}-\\d{4,}$`).test(pathname)) {
        return false;
      }
    }

    return true;
  } catch {
    return false;
  }
}

export function hasValidAsaasInvoice(store: {
  slug?: string | null;
  asaasPaymentUrl?: string | null;
  asaasSubscriptionId?: string | null;
  asaasCustomerId?: string | null;
}): boolean {
  const subId = String(store.asaasSubscriptionId || '').toLowerCase();
  const custId = String(store.asaasCustomerId || '').toLowerCase();

  if (
    subId.startsWith('sub_fallback_') ||
    subId.startsWith('sub_mock_') ||
    custId.startsWith('cus_fallback_') ||
    custId.startsWith('cus_mock_')
  ) {
    return false;
  }

  return isValidAsaasInvoiceUrl(store.asaasPaymentUrl, store.slug);
}
