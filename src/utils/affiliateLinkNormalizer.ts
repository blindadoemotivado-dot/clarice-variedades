export type AffiliateLinkStatus =
  | 'short_affiliate'
  | 'tagged_affiliate'
  | 'auto_converted_pc'
  | 'untagged_warning'
  | 'shopee_pc_clean'
  | 'other';

export interface AffiliateStoreConfig {
  matt_word?: string | null;
  matt_tool?: string | null;
}

export interface NormalizedAffiliateUrlResult {
  url: string;
  status: AffiliateLinkStatus;
}

export interface ExtractedMlAffiliateParams {
  matt_word: string | null;
  matt_tool: string | null;
}

const ML_NOISE_PARAMS = new Set([
  'polycard_client',
  'deal_print_id',
  'tracking_id',
  'sid',
  'position',
  'pdp_filters',
]);

const SHOPEE_NOISE_PARAMS = new Set([
  'sp_atk',
  'xptdk',
  'uls_trackid',
]);

/**
 * Extrai matt_word e matt_tool de qualquer URL de afiliado do Mercado Livre.
 */
export function extractMlAffiliateParams(sampleUrl: string): ExtractedMlAffiliateParams {
  if (!sampleUrl || typeof sampleUrl !== 'string') {
    return { matt_word: null, matt_tool: null };
  }
  const trimmed = sampleUrl.trim();
  let mattWord: string | null = null;
  let mattTool: string | null = null;

  try {
    const parsed = new URL(trimmed);
    mattWord =
      parsed.searchParams.get('matt_word') ||
      parsed.searchParams.get('mattWord') ||
      null;
    mattTool =
      parsed.searchParams.get('matt_tool') ||
      parsed.searchParams.get('mattTool') ||
      null;
  } catch {
    const wordMatch = trimmed.match(/[?&]matt_word=([^&#]+)/i);
    if (wordMatch?.[1]) mattWord = decodeURIComponent(wordMatch[1]);
    const toolMatch = trimmed.match(/[?&]matt_tool=([^&#]+)/i);
    if (toolMatch?.[1]) mattTool = decodeURIComponent(toolMatch[1]);
  }

  return {
    matt_word: mattWord?.trim() || null,
    matt_tool: mattTool?.trim() || null,
  };
}

/**
 * Normaliza URLs de produtos (PC ou mobile) garantindo limpeza de ruído e injeção de tag de afiliado.
 */
export function normalizeAffiliateProductUrl(
  rawUrl: string,
  storeConfig?: AffiliateStoreConfig | null
): NormalizedAffiliateUrlResult {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { url: '', status: 'other' };
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { url: '', status: 'other' };
  }

  const lower = trimmed.toLowerCase();

  // a) Links curtos oficiais (ML e Shopee)
  const isOfficialShortLink =
    /(?:^|\/\/)(?:www\.)?meli\.la\//i.test(lower) ||
    /(?:^|\/\/)(?:www\.)?mercadolivre\.com(?:\.br)?\/sec\//i.test(lower) ||
    /(?:^|\/\/)(?:www\.)?shope\.ee\//i.test(lower) ||
    /(?:^|\/\/)(?:www\.)?s\.shopee\.com\.br\//i.test(lower) ||
    /(?:^|\/\/)(?:www\.)?shp\.ee\//i.test(lower);

  if (isOfficialShortLink) {
    return { url: trimmed, status: 'short_affiliate' };
  }

  // b / c) Mercado Livre (URLs longas do PC ou navegador)
  if (lower.includes('mercadolivre.com') || lower.includes('mercadolibre.com')) {
    const existing = extractMlAffiliateParams(trimmed);
    if (existing.matt_word) {
      return { url: trimmed, status: 'tagged_affiliate' };
    }

    let cleanedUrl = trimmed.split('#')[0] || trimmed;
    try {
      const parsed = new URL(trimmed);
      parsed.hash = '';
      for (const param of [...parsed.searchParams.keys()]) {
        if (ML_NOISE_PARAMS.has(param.toLowerCase())) {
          parsed.searchParams.delete(param);
        }
      }

      const mattWord = storeConfig?.matt_word?.trim();
      const mattTool = storeConfig?.matt_tool?.trim();

      if (mattWord) {
        parsed.searchParams.set('matt_word', mattWord);
        if (mattTool) {
          parsed.searchParams.set('matt_tool', mattTool);
        }
        return { url: parsed.toString(), status: 'auto_converted_pc' };
      }

      cleanedUrl = parsed.toString();
      return { url: cleanedUrl, status: 'untagged_warning' };
    } catch {
      const mattWord = storeConfig?.matt_word?.trim();
      const mattTool = storeConfig?.matt_tool?.trim();
      if (mattWord) {
        const sep = cleanedUrl.includes('?') ? '&' : '?';
        const parts = [`matt_word=${encodeURIComponent(mattWord)}`];
        if (mattTool) parts.push(`matt_tool=${encodeURIComponent(mattTool)}`);
        return { url: `${cleanedUrl}${sep}${parts.join('&')}`, status: 'auto_converted_pc' };
      }
      return { url: cleanedUrl, status: 'untagged_warning' };
    }
  }

  // d) Shopee (URL comum copiada do PC)
  if (lower.includes('shopee.com')) {
    let cleanedUrl = trimmed.split('#')[0] || trimmed;
    try {
      const parsed = new URL(trimmed);
      parsed.hash = '';
      for (const param of [...parsed.searchParams.keys()]) {
        const lowParam = param.toLowerCase();
        if (SHOPEE_NOISE_PARAMS.has(lowParam) || lowParam.startsWith('utm_')) {
          parsed.searchParams.delete(param);
        }
      }
      cleanedUrl = parsed.toString();
    } catch {
      // mantém cleanedUrl sem fragmento
    }
    return { url: cleanedUrl, status: 'shopee_pc_clean' };
  }

  return { url: trimmed, status: 'other' };
}
