import { createServerFn } from '@tanstack/react-start';
import { createClient } from '@supabase/supabase-js';
import * as shopeeOpenApi from './shopeeOpenApi';
import { normalizePrice } from '@/utils/shopeeSharedText';
import { normalizeAffiliateProductUrl } from '@/utils/affiliateLinkNormalizer';

export interface ExtractProductMetadataResult {
  success: boolean;
  title?: string | undefined;
  currentPrice?: string | undefined;
  originalPrice?: string | undefined;
  imageUrl?: string | undefined;
  marketplace?: 'mercadolivre' | 'shopee' | undefined;
  category?: string | undefined;
  resolvedUrl?: string | undefined;
  partial?: boolean | undefined;
  warning?: string | undefined;
  error?: string | undefined;
}

export interface ExtractProductMetadataOptions {
  lojaSlug?: string | undefined;
  shopeeAppId?: string | undefined;
  shopeeSecret?: string | undefined;
  preservedCurrentPrice?: string | undefined;
  preservedOriginalPrice?: string | undefined;
}

/**
 * Decodifica entidades HTML comuns e numéricas no título
 */
export function decodeHtmlEntities(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&#34;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#43;/g, '+')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, dec) => {
      try {
        return String.fromCharCode(parseInt(dec, 10));
      } catch {
        return _;
      }
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      try {
        return String.fromCharCode(parseInt(hex, 16));
      } catch {
        return _;
      }
    });
}

function isGenericMarketplaceTitle(title: string): boolean {
  const t = (title || '').trim();
  if (t.length < 3) return true;
  return /^(?:mercado\s*liv[re]e|mercado\s*libre|shopee(?:\s*brasil)?|fa[çc]a\s*login|entre\s*na\s*sua\s*conta|verificação|security\s*check|access\s*denied)$/i.test(
    t
  );
}

function cleanTitle(raw: string): string {
  const decoded = decodeHtmlEntities(raw);
  const cleaned = decoded
    .replace(/\s*-\s*R\$\s*[\d.,]+.*$/i, '')
    .replace(/\s*\|\s*(Mercado\s*Livre|Shopee|Frete\s*Gr[áa]tis).*$/i, '')
    .replace(/\s*-\s*(Mercado\s*Livre|Shopee).*$/i, '')
    .replace(/\s*\.\.\.$/, '')
    .trim();
  return isGenericMarketplaceTitle(cleaned) ? '' : cleaned;
}

let mlTokenCache: { token: string; expiresAt: number } | null = null;

export function clearMercadoLibreTokenCacheForTests() {
  mlTokenCache = null;
}

/**
 * Obtém e cacheia token OAuth client_credentials do Mercado Livre quando ML_CLIENT_ID e ML_CLIENT_SECRET estão configurados.
 */
export async function getMercadoLibreAccessToken(): Promise<string | undefined> {
  const clientId = process.env['ML_CLIENT_ID']?.trim();
  const clientSecret = process.env['ML_CLIENT_SECRET']?.trim();
  if (!clientId || !clientSecret) return undefined;

  if (mlTokenCache && mlTokenCache.expiresAt > Date.now() + 60_000) {
    return mlTokenCache.token;
  }

  try {
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
    });
    const tokenRes = await fetch('https://api.mercadolibre.com/oauth/token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
      signal: AbortSignal.timeout(4000),
    });

    if (!tokenRes.ok) return undefined;
    const data = await tokenRes.json();
    if (data?.access_token) {
      const ttlMs = (Number(data.expires_in) || 21600) * 1000;
      mlTokenCache = {
        token: String(data.access_token),
        expiresAt: Date.now() + ttlMs,
      };
      return mlTokenCache.token;
    }
  } catch {
    // Fallback para chamada pública sem token
  }
  return undefined;
}

/**
 * Função de extração pura para obter metadados reais (título, preço e foto).
 * Poka-Yoke: NUNCA preenche preços ou fotos com dados falsos/mockados (zero Unsplash / zero 79.90).
 */
export async function extractProductMetadata(
  rawUrl: string,
  options?: ExtractProductMetadataOptions
): Promise<ExtractProductMetadataResult> {
  const currentUrl = rawUrl?.trim();
  if (!currentUrl) {
    return { success: false, error: 'URL inválida.' };
  }

  try {
    const isMeliLa =
      currentUrl.includes('meli.la') ||
      currentUrl.includes('/sec/') ||
      currentUrl.includes('/social/');
    const isShopee = currentUrl.includes('shopee') || currentUrl.includes('shp.ee');
    const marketplace: 'mercadolivre' | 'shopee' = isShopee ? 'shopee' : 'mercadolivre';
    let resolvedUrl = currentUrl;
    let html = '';

    // 1. Tenta buscar no banco de dados produtos_clarice se já existe por MLB ou affiliate_url
    const env = process.env;
    const supabaseUrl =
      env['VITE_SUPABASE_URL'] ||
      env['SUPABASE_URL'] ||
      'https://tuxvpzeciwxgxhmcrprt.supabase.co';
    const supabaseKey =
      env['SUPABASE_SERVICE_ROLE_KEY'] ||
      env['VITE_SUPABASE_ANON_KEY'] ||
      '';

    const mlbMatch = currentUrl.match(/MLB-?(\d{6,12})/i);
    const extractedMlb = mlbMatch && mlbMatch[1] ? `MLB-${mlbMatch[1]}` : null;

    if (supabaseKey && (extractedMlb || !isShopee)) {
      try {
        const supabase = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false } });
        let query = supabase.from('produtos_clarice').select('title, current_price, original_price, image_url, category');

        if (extractedMlb) {
          query = query.or(`mlb_id.ilike.%${extractedMlb}%,affiliate_url.ilike.%${extractedMlb}%`);
        } else {
          query = query.ilike('affiliate_url', `%${currentUrl.slice(0, 40)}%`);
        }

        const { data, error } = await query.limit(1).maybeSingle();
        if (!error && data && data.title && data.current_price && data.image_url) {
          return {
            success: true,
            title: String(data.title),
            currentPrice: Number(data.current_price).toFixed(2).replace('.', ','),
            originalPrice: data.original_price ? Number(data.original_price).toFixed(2).replace('.', ',') : undefined,
            imageUrl: String(data.image_url),
            category: data.category ? String(data.category) : undefined,
            marketplace,
            resolvedUrl,
            partial: false,
          };
        }
      } catch {
        // ignore DB error, proceed to fetch
      }
    }

    // 2. Para links encurtados da Shopee (1 salto para obter itemId) ou ML (até 5 saltos para URL real)
    if (
      currentUrl.includes('s.shopee.com.br') ||
      currentUrl.includes('shp.ee') ||
      currentUrl.includes('meli.la') ||
      currentUrl.includes('/sec/')
    ) {
      try {
        const maxHops = isShopee ? 1 : 5;
        let hopUrl = currentUrl;
        for (let hop = 0; hop < maxHops; hop++) {
          const manualRes = await fetch(hopUrl, {
            redirect: 'manual',
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            },
          });
          const loc = manualRes.headers.get('location');
          if (!loc) break;
          const nextUrl = loc.startsWith('http') ? loc : new URL(loc, hopUrl).toString();
          resolvedUrl = nextUrl;
          hopUrl = nextUrl;
          if (!isShopee && /MLB-?\d{6,14}/i.test(nextUrl) && !nextUrl.includes('/sec/')) {
            break;
          }
        }
      } catch {
        // ignore
      }
    }

    // 3. Fetch inicial inteligente:
    // Para Shopee, mantém currentUrl (s.shopee.com.br com WhatsApp UA entrega HTML SSR com título e foto).
    // Para ML longo do PC com wid=MLB..., prioriza https://produto.mercadolivre.com.br/MLB-{wid} com WhatsApp UA
    // pois páginas /p/MLB... ativam account-verification enquanto produto.mercadolivre.com.br entrega OpenGraph completo.
    const widMatch = (resolvedUrl + ' ' + currentUrl).match(/[?&]wid=MLB-?(\d{6,14})/i);
    const widUrl = widMatch?.[1]
      ? `https://produto.mercadolivre.com.br/MLB-${widMatch[1]}`
      : null;

    let targetFetchUrl = isShopee ? currentUrl : (widUrl || resolvedUrl || currentUrl);
    if (!isShopee && !widUrl && !targetFetchUrl.includes('meli.la') && !targetFetchUrl.includes('/sec/')) {
      const cleaned = normalizeAffiliateProductUrl(targetFetchUrl);
      if (cleaned.url) targetFetchUrl = cleaned.url;
    }

    const primaryUa = widUrl
      ? 'WhatsApp/2.23.20.0'
      : isMeliLa
        ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
        : 'WhatsApp/2.23.20.76 I';

    try {
      const fetchHeaders: Record<string, string> = {
        'User-Agent': primaryUa,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
      };
      if (!primaryUa.includes('WhatsApp')) {
        fetchHeaders['Sec-Fetch-Dest'] = 'document';
        fetchHeaders['Sec-Fetch-Mode'] = 'navigate';
        fetchHeaders['Sec-Fetch-Site'] = 'none';
        fetchHeaders['Sec-Fetch-User'] = '?1';
        fetchHeaders['Upgrade-Insecure-Requests'] = '1';
      }
      const res = await fetch(targetFetchUrl, {
        method: 'GET',
        redirect: 'follow',
        headers: fetchHeaders,
      });
      if (res.url && res.url !== currentUrl && resolvedUrl === currentUrl) {
        resolvedUrl = res.url;
      }
      if (res.ok) {
        html = await res.text();
      }
    } catch {
      // primary fetch failed
    }

    // Fallback: se o HTML retornado for muito pequeno (< 1000 bytes) ou contiver desafio de verificação, tenta o UA alternativo
    const isChallenge = html.includes('account-verification') || html.includes('px-captcha');
    if (!html || html.length < 1000 || isChallenge) {
      const fallbackUa = primaryUa.includes('WhatsApp')
        ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
        : 'WhatsApp/2.23.20.76 I';
      try {
        const fallbackRes = await fetch(targetFetchUrl, {
          method: 'GET',
          redirect: 'follow',
          headers: {
            'User-Agent': fallbackUa,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8',
          },
        });
        if (fallbackRes.ok) {
          const fbHtml = await fallbackRes.text();
          if (fbHtml.length > 1000 && !fbHtml.includes('account-verification')) {
            html = fbHtml;
            resolvedUrl = fallbackRes.url || resolvedUrl;
          }
        }
      } catch {
        // fallback fetch error
      }
    }

    let extractedTitle = '';
    let extractedPrice: string | undefined = options?.preservedCurrentPrice
      ? normalizePrice(options.preservedCurrentPrice) || options.preservedCurrentPrice
      : undefined;
    let originalPrice: string | undefined = options?.preservedOriginalPrice
      ? normalizePrice(options.preservedOriginalPrice) || options.preservedOriginalPrice
      : undefined;
    let extractedImage: string | undefined = undefined;

    // 4. Se for Mercado Livre, resolve links /social/ e consulta a API Oficial JSON (api.mercadolibre.com)
    if (!isShopee) {
      if (resolvedUrl.includes('/social/') && html) {
        const innerProductMatch = html.match(
          /https?:\/\/(?:produto\.|www\.)?mercadolivre\.com\.br\/[^\s"'<>\\]*(?:\/p\/MLB\d{6,14}|MLB-?\d{6,14})[^\s"'<>\\]*/i
        );
        if (innerProductMatch?.[0]) {
          const innerUrl = innerProductMatch[0].replace(/\\u002F/gi, '/');
          resolvedUrl = innerUrl;
          if (!/\/p\/MLB\d+/i.test(innerUrl) && !/MLB-?\d+/i.test(innerUrl)) {
            try {
              const innerRes = await fetch(innerUrl, {
                method: 'GET',
                redirect: 'follow',
                headers: {
                  'User-Agent':
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                  'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8',
                },
              });
              if (innerRes.ok) {
                const innerHtml = await innerRes.text();
                if (innerHtml.length > 1000 && !innerHtml.includes('account-verification')) {
                  html = innerHtml;
                  resolvedUrl = innerRes.url || innerUrl;
                }
              }
            } catch {
              // ignore inner fetch failure
            }
          }
        }
      }

      const mlToken = await getMercadoLibreAccessToken();
      const mlHeaders: Record<string, string> = {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0',
      };
      if (mlToken) {
        mlHeaders['Authorization'] = `Bearer ${mlToken}`;
      }

      const combinedSource = `${resolvedUrl} ${currentUrl} ${html}`;

      // 4a. Página de catálogo (/p/MLB...)
      const catalogMatch = combinedSource.match(/\/p\/(MLB\d{6,14})/i);
      const catalogProductId = catalogMatch?.[1]?.toUpperCase();
      if (catalogProductId) {
        try {
          const prodRes = await fetch(`https://api.mercadolibre.com/products/${catalogProductId}`, {
            headers: mlHeaders,
            signal: AbortSignal.timeout(3500),
          });
          if (prodRes.ok) {
            const prod = await prodRes.json();
            if (prod.name && !extractedTitle) extractedTitle = cleanTitle(String(prod.name));
            const prodPic = prod.pictures?.[0]?.secure_url || prod.pictures?.[0]?.url;
            if (prodPic && !extractedImage) extractedImage = String(prodPic);
            if (prod.buy_box_winner?.price && !extractedPrice) {
              extractedPrice = normalizePrice(prod.buy_box_winner.price);
            }
            if (prod.buy_box_winner?.original_price && !originalPrice) {
              originalPrice = normalizePrice(prod.buy_box_winner.original_price);
            }

            if (!extractedPrice && prod.buy_box_winner?.item_id) {
              try {
                const winnerRes = await fetch(
                  `https://api.mercadolibre.com/items/${prod.buy_box_winner.item_id}`,
                  { headers: mlHeaders, signal: AbortSignal.timeout(3000) }
                );
                if (winnerRes.ok) {
                  const winnerItem = await winnerRes.json();
                  if (winnerItem.price && !extractedPrice) {
                    extractedPrice = normalizePrice(winnerItem.price);
                  }
                  if (winnerItem.original_price && !originalPrice) {
                    originalPrice = normalizePrice(winnerItem.original_price);
                  }
                }
              } catch {
                // ignore winner item fetch error
              }
            }
          }
        } catch {
          // ignore catalog product fetch error
        }

        // Fallback para /products/{id}/items se ainda faltar preço ou imagem
        if (!extractedPrice || !extractedImage) {
          try {
            const itemsRes = await fetch(
              `https://api.mercadolibre.com/products/${catalogProductId}/items?status=active&limit=1`,
              { headers: mlHeaders, signal: AbortSignal.timeout(3500) }
            );
            if (itemsRes.ok) {
              const itemsData = await itemsRes.json();
              const firstItem = Array.isArray(itemsData?.results)
                ? itemsData.results[0]
                : Array.isArray(itemsData)
                  ? itemsData[0]
                  : null;
              if (firstItem) {
                if (firstItem.title && !extractedTitle) extractedTitle = cleanTitle(String(firstItem.title));
                if (firstItem.price && !extractedPrice) extractedPrice = normalizePrice(firstItem.price);
                if (firstItem.original_price && !originalPrice) {
                  originalPrice = normalizePrice(firstItem.original_price);
                }
                const firstImg =
                  firstItem.pictures?.[0]?.secure_url ||
                  firstItem.pictures?.[0]?.url ||
                  (firstItem.thumbnail ? String(firstItem.thumbnail).replace(/-I\.jpg$/i, '-O.jpg') : undefined);
                if (firstImg && !extractedImage) extractedImage = firstImg;
              }
            }
          } catch {
            // ignore catalog items fallback error
          }
        }
      }

      // 4b. Anúncio direto (MLB...)
      if (!extractedTitle || !extractedPrice || !extractedImage) {
        const mlbMatchFull = combinedSource.match(/MLB-?([0-9]{8,14})/i);
        const itemId = mlbMatchFull?.[1] ? `MLB${mlbMatchFull[1]}` : undefined;
        if (itemId && itemId !== catalogProductId) {
          try {
            const apiRes = await fetch(`https://api.mercadolibre.com/items/${itemId}`, {
              headers: mlHeaders,
              signal: AbortSignal.timeout(3500),
            });
            if (apiRes.ok) {
              const item = await apiRes.json();
              if (item.title && !extractedTitle) extractedTitle = cleanTitle(item.title);
              if (item.price && !extractedPrice) extractedPrice = normalizePrice(item.price);
              if (item.original_price && !originalPrice) originalPrice = normalizePrice(item.original_price);
              const itemImg =
                item.pictures?.[0]?.secure_url ||
                item.pictures?.[0]?.url ||
                (item.thumbnail ? String(item.thumbnail).replace(/-I\.jpg$/i, '-O.jpg') : undefined);
              if (itemImg && !extractedImage) extractedImage = itemImg;
            }
          } catch {
            // ignore API error, continue to HTML layers
          }
        }
      }
    }

    // 4b. Se for Shopee, tenta consultar a Shopee Affiliate Open API (GraphQL) oficial
    if (isShopee) {
      const itemId =
        shopeeOpenApi.extractShopeeItemId(resolvedUrl) ||
        shopeeOpenApi.extractShopeeItemId(currentUrl) ||
        shopeeOpenApi.extractShopeeItemId(html);
      if (itemId) {
        let shopeeAppId = options?.shopeeAppId?.trim();
        let shopeeSecret = options?.shopeeSecret?.trim();

        // Se a loja não passou ou passou secret legado com "|", tenta buscar credenciais da loja ou variáveis globais
        if ((!shopeeAppId || !shopeeSecret || shopeeSecret.includes('|')) && options?.lojaSlug && supabaseKey) {
          try {
            const supabase = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false } });
            const { data: storeData } = await supabase
              .from('lojas_afiliados')
              .select('shopee_app_id, shopee_secret')
              .eq('slug', options.lojaSlug)
              .maybeSingle();

            if (storeData) {
              if (storeData.shopee_app_id) shopeeAppId = storeData.shopee_app_id;
              if (storeData.shopee_secret && !storeData.shopee_secret.includes('|')) {
                shopeeSecret = storeData.shopee_secret;
              }
            }
          } catch {
            // ignore
          }
        }

        // Fallback para variáveis de ambiente globais da aplicação
        if (!shopeeAppId) {
          shopeeAppId =
            env['SHOPEE_APP_ID'] ||
            env['SHOPEE_AFFILIATE_APP_ID'] ||
            env['VITE_SHOPEE_APP_ID'] ||
            env['VITE_SHOPEE_AFFILIATE_APP_ID'] ||
            '';
        }
        if (!shopeeSecret || shopeeSecret.includes('|')) {
          shopeeSecret =
            env['SHOPEE_SECRET'] ||
            env['SHOPEE_AFFILIATE_SECRET'] ||
            env['VITE_SHOPEE_SECRET'] ||
            env['VITE_SHOPEE_AFFILIATE_SECRET'] ||
            '';
        }

        // Se ainda não tiver credenciais, busca na loja mestre 'clarice'
        if ((!shopeeAppId || !shopeeSecret || shopeeSecret.includes('|')) && supabaseKey) {
          try {
            const supabase = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false } });
            const { data: masterStore } = await supabase
              .from('lojas_afiliados')
              .select('shopee_app_id, shopee_secret')
              .eq('slug', 'clarice')
              .maybeSingle();

            if (masterStore) {
              if (!shopeeAppId && masterStore.shopee_app_id) {
                shopeeAppId = masterStore.shopee_app_id;
              }
              if (
                (!shopeeSecret || shopeeSecret.includes('|')) &&
                masterStore.shopee_secret &&
                !masterStore.shopee_secret.includes('|')
              ) {
                shopeeSecret = masterStore.shopee_secret;
              }
            }
          } catch {
            // ignore
          }
        }

        if (shopeeAppId && shopeeSecret && !shopeeSecret.includes('|')) {
          try {
            const openApiOffer = await shopeeOpenApi.fetchShopeeProductOffer(itemId, {
              appId: shopeeAppId,
              secret: shopeeSecret,
            });

            if (openApiOffer && openApiOffer.title) {
              const curPrice =
                openApiOffer.currentPrice || options?.preservedCurrentPrice || undefined;
              const origPrice =
                openApiOffer.originalPrice || options?.preservedOriginalPrice || undefined;

              return {
                success: true,
                title: cleanTitle(openApiOffer.title),
                currentPrice: curPrice,
                originalPrice: origPrice,
                imageUrl: openApiOffer.imageUrl || undefined,
                marketplace: 'shopee',
                resolvedUrl,
                partial: !curPrice || !openApiOffer.imageUrl,
              };
            }
          } catch (apiErr) {
            console.warn('[productMetadataServerFn] Erro Shopee Open API:', apiErr);
          }
        }
      }
    }

    // 5. Extração de Título Real via HTML
    // Para Shopee: a meta description contém o título completo sem truncar com '...'
    if (isShopee && html) {
      const descMatch =
        html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i) ||
        html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*name=["']description["']/i);
      const desc = descMatch?.[1];
      if (desc) {
        const buyMatch = desc.match(/Compre\s+(.*?)\s+na Shopee Brasil!/i);
        if (buyMatch?.[1]) {
          extractedTitle = cleanTitle(buyMatch[1]);
        }
      }
    }

    // Extração no og:title (captura preço embutido ex: "- R$ 32,99" e limpa título)
    if (html) {
      const ogTitleMatch =
        html.match(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i) ||
        html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:title["']/i) ||
        html.match(/<meta[^>]*name=["']twitter:title["'][^>]*content=["']([^"']+)["']/i);

      if (ogTitleMatch?.[1]) {
        const rawOgTitle = ogTitleMatch[1];
        if (!extractedPrice) {
          const tpMatch = rawOgTitle.match(/-\s*R\$\s*([\d.,]+)/i) || rawOgTitle.match(/R\$\s*([\d.,]+)/i);
          if (tpMatch) {
            const norm = normalizePrice(tpMatch[1]);
            if (norm) extractedPrice = norm;
          }
        }
        if (!extractedTitle) {
          const cleanedOg = cleanTitle(rawOgTitle);
          if (cleanedOg && !/^mercado\s*liv[re]e$/i.test(cleanedOg)) {
            extractedTitle = cleanedOg;
          }
        }
      }

      if (!extractedTitle) {
        const titleTagMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
        if (titleTagMatch?.[1]) {
          const cleanedTag = cleanTitle(titleTagMatch[1]);
          if (cleanedTag && !/^mercado\s*liv[re]e$/i.test(cleanedTag)) {
            extractedTitle = cleanedTag;
          }
        }
      }
    }

    // Fallback de título derivado dos slugs da URL
    if (!extractedTitle) {
      const urlsToInspect = [resolvedUrl, currentUrl];
      for (const u of urlsToInspect) {
        if (isShopee) {
          const shopeeSlugMatch = u.match(/shopee\.com\.br\/([^?]+)-i\./i);
          if (shopeeSlugMatch?.[1]) {
            const rawSlug = decodeURIComponent(shopeeSlugMatch[1]).replace(/[-_]+/g, ' ').trim();
            if (rawSlug) {
              extractedTitle = cleanTitle(rawSlug.charAt(0).toUpperCase() + rawSlug.slice(1));
              break;
            }
          }
        } else {
          const catalogSlugMatch = u.match(/mercadolivre\.com(?:\.br)?\/([a-z0-9-]+)\/p\/MLB\d+/i);
          if (catalogSlugMatch?.[1]) {
            const rawSlug = decodeURIComponent(catalogSlugMatch[1]).replace(/[-_]+/g, ' ').trim();
            if (rawSlug) {
              extractedTitle = cleanTitle(rawSlug.replace(/\b\w/g, (c) => c.toUpperCase()));
              if (extractedTitle) break;
            }
          }
          const mlSlugMatch = u.match(/MLB-?\d+-([a-zA-Z0-9_-]+)/i);
          if (mlSlugMatch?.[1]) {
            const rawSlug = decodeURIComponent(mlSlugMatch[1]).replace(/[-_]+/g, ' ').trim();
            if (rawSlug) {
              extractedTitle = cleanTitle(rawSlug.replace(/\b\w/g, (c) => c.toUpperCase()));
              if (extractedTitle) break;
            }
          }
          const mlPathSlug = u.split('/').find((s) => /[a-z]-[a-z]/i.test(s) && !/MLB/i.test(s));
          if (mlPathSlug) {
            extractedTitle = cleanTitle(mlPathSlug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()));
            if (extractedTitle) break;
          }
        }
      }
    }

    // 6. Extração de Imagem Real (ZERO UNSPLASH - se não achar, fica undefined)
    if (!extractedImage && html) {
      const ogImgMatch =
        html.match(/<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i) ||
        html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:image["']/i) ||
        html.match(/<meta[^>]*name=["']twitter:image["'][^>]*content=["']([^"']+)["']/i);

      if (ogImgMatch?.[1] && ogImgMatch[1].startsWith('http')) {
        const candidate = ogImgMatch[1].trim();
        // Ignorar imagens genéricas de logo
        if (!candidate.includes('homepagefe') && !candidate.includes('shopee-logo') && !candidate.includes('logo_ml')) {
          extractedImage = candidate;
        }
      }
    }

    // 7. Extração de Preço Real Multi-Camada (ZERO PREÇO INVENTADO)
    if (!extractedPrice && html) {
      // 7.1 Meta tags explícitas de preço (og:price, product:price, twitter:data1)
      const priceMatch =
        html.match(/<meta[^>]*property=["'](?:product:price:amount|og:price:amount)["'][^>]*content=["']([\d.,]+)["']/i) ||
        html.match(/<meta[^>]*content=["']([\d.,]+)["'][^>]*property=["'](?:product:price:amount|og:price:amount)["']/i) ||
        html.match(/<meta[^>]*name=["']twitter:data1["'][^>]*content=["'](?:R\$\s*)?([\d.,]+)["']/i);

      if (priceMatch?.[1]) {
        const norm = normalizePrice(priceMatch[1]);
        if (norm) extractedPrice = norm;
      }
    }

    if (!extractedPrice && html) {
      // 7.2 Extração de preço dentro do og:description ou description
      const descMatches = [
        html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["']/i)?.[1],
        html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:description["']/i)?.[1],
        html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i)?.[1],
        html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*name=["']description["']/i)?.[1],
      ].filter(Boolean) as string[];

      for (const descText of descMatches) {
        // Formato De R$ X por R$ Y
        const dePor = descText.match(/(?:de|de\s*r\$)\s*R?\$?\s*([\d.,]+)\s*(?:por|por\s*r\$)\s*R?\$?\s*([\d.,]+)/i);
        if (dePor) {
          const orig = normalizePrice(dePor[1]);
          const cur = normalizePrice(dePor[2]);
          if (cur) {
            extractedPrice = cur;
            if (orig && !originalPrice) originalPrice = orig;
            break;
          }
        }
        // Formato - R$ X ou por R$ X
        const pMatch =
          descText.match(/-\s*R\$\s*([\d.,]+)/i) ||
          descText.match(/(?:por|apenas)\s*(?:R\$\s*)?([\d.,]+)/i) ||
          descText.match(/R\$\s*([\d.,]+)/i);
        if (pMatch) {
          const cur = normalizePrice(pMatch[1]);
          if (cur) {
            extractedPrice = cur;
            break;
          }
        }
      }
    }

    // 7.3 Preço original (De) em aria-label ("Antes: 65 reais com 09 centavos")
    if (!originalPrice && html) {
      const prevAriaMatch = html.match(/aria-label=["']Antes:\s*(\d+)\s*reais(?:\s*com\s*(\d+)\s*centavos)?["']/i);
      if (prevAriaMatch) {
        const r = prevAriaMatch[1];
        const c = prevAriaMatch[2] || '00';
        originalPrice = `${r},${c.padStart(2, '0')}`;
      }
    }

    // 7.4 Preço em blocos .andes-money-amount
    if (!extractedPrice && html) {
      const andesMatch = html.match(
        /class=["'][^"']*andes-money-amount[^"']*["'][\s\S]*?class=["'][^"']*andes-money-amount__fraction[^"']*["'][^>]*>(\d+)<\/span>(?:[\s\S]*?class=["'][^"']*andes-money-amount__cents[^"']*["'][^>]*>(\d+)<\/span>)?/i
      );
      if (andesMatch) {
        const f = andesMatch[1];
        const c = andesMatch[2] || '00';
        extractedPrice = `${f},${c.padStart(2, '0')}`;
      }
    }

    // 7.5 Extração via JSON-LD estruturado se disponível
    if (html && (!extractedImage || !extractedPrice || !extractedTitle)) {
      const ldMatches = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
      for (const m of ldMatches) {
        try {
          const parsed = JSON.parse(m[1]);
          const item = Array.isArray(parsed) ? parsed[0] : parsed;
          if (item) {
            if (!extractedTitle && item.name) {
              extractedTitle = cleanTitle(String(item.name));
            }
            if (!extractedImage && item.image) {
              const img = Array.isArray(item.image) ? item.image[0] : item.image;
              if (typeof img === 'string' && img.startsWith('http')) extractedImage = img;
              else if (img?.url && typeof img.url === 'string') extractedImage = img.url;
            }
            if (!extractedPrice && item.offers) {
              const offers = Array.isArray(item.offers) ? item.offers[0] : item.offers;
              const p = offers?.price || offers?.lowPrice;
              if (p) extractedPrice = Number(p).toFixed(2).replace('.', ',');
            }
          }
        } catch {
          // json parse error
        }
      }
    }

    if (!extractedTitle && !extractedImage) {
      return {
        success: false,
        error: 'Não foi possível extrair dados automaticamente deste link. Preencha os campos manualmente.',
      };
    }

    const isPartial = !extractedPrice || !extractedImage;
    const warning = isPartial
      ? isShopee
        ? (!extractedImage
            ? '⚠️ A Shopee bloqueou a leitura automática de preço e foto deste link. Confira o título extraído e preencha o preço e a imagem manualmente (ou use o botão Enviar Foto).'
            : '⚠️ A Shopee bloqueou a leitura automática de preço deste link. Confira o título e foto extraídos e preencha o preço manualmente.')
        : (!extractedImage
            ? '⚠️ O Mercado Livre bloqueou a leitura automática de preço e foto deste link. Preencha os dados manualmente.'
            : '⚠️ O Mercado Livre bloqueou a leitura automática de preço deste link. Preencha o preço manualmente.')
      : undefined;

    return {
      success: true,
      title: extractedTitle || undefined,
      currentPrice: extractedPrice,
      originalPrice,
      imageUrl: extractedImage,
      marketplace,
      resolvedUrl,
      partial: isPartial,
      warning,
    };
  } catch (err: any) {
    return {
      success: false,
      error: `Erro ao extrair metadados: ${err?.message || 'Falha de conexão'}`,
    };
  }
}

/**
 * Server Function para extrair metadados reais (título, preços e foto)
 * a partir de qualquer link de produto do Mercado Livre ou Shopee.
 */
export const extractProductMetadataServerFn = createServerFn({ method: 'POST' })
  .validator((d: {
    url: string;
    lojaSlug?: string;
    shopeeAppId?: string;
    shopeeSecret?: string;
    preservedCurrentPrice?: string;
    preservedOriginalPrice?: string;
  }) => d)
  .handler(async (ctx): Promise<ExtractProductMetadataResult> => {
    return extractProductMetadata(ctx.data?.url || '', {
      lojaSlug: ctx.data?.lojaSlug,
      shopeeAppId: ctx.data?.shopeeAppId,
      shopeeSecret: ctx.data?.shopeeSecret,
      preservedCurrentPrice: ctx.data?.preservedCurrentPrice,
      preservedOriginalPrice: ctx.data?.preservedOriginalPrice,
    });
  });
