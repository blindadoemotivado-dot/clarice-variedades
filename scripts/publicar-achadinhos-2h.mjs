#!/usr/bin/env node
/**
 * Clarice Achadinhos — Sincronizador e Publicador Automático (Ciclo de 2 em 2 horas)
 *
 * Recursos:
 *  - Lê credenciais exclusivamente de variáveis de ambiente (.env / .env.local).
 *  - Etapa 1 (Sync): Recheca lote rotativo de produtos já publicados da loja (--sync-limit=N):
 *      * Atualiza preço e desconto quando há alteração, preservando links curtos e tags de afiliado.
 *      * Desativa (status='inativo', active=false) produtos pausados, esgotados ou indisponíveis.
 *  - Etapa 2 (Publicação): Coleta novos achadinhos (API ML + .edge-ml-profile + fila opcional),
 *      deduplica por MLB ID, URL canônica e título normalizado, aplica tags e publica na loja.
 *  - Suporta --dry-run, --limit=N, --sync-limit=N, --store=<slug> e --loop (2h).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const LOG_DIR = path.join(__dirname, 'logs');
const LOG_FILE = path.join(LOG_DIR, 'publicar-achadinhos-2h.log');

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

const OFFICIAL_CATEGORIES = [
  'Infantil & Bebês',
  'Casa & Cozinha',
  'Eletroportáteis',
  'Eletrônicos',
  'Ferramentas',
  'Beleza & Saúde',
];
const OFFICIAL_CATEGORIES_SET = new Set(OFFICIAL_CATEGORIES);

const CATEGORY_ALIASES = new Map([
  ['organizacao & utilidades', 'Casa & Cozinha'],
  ['utilidades domesticas', 'Casa & Cozinha'],
  ['casa & decoracao', 'Casa & Cozinha'],
]);

export function normalizeOfficialCategory(rawCategory) {
  const trimmed = String(rawCategory || '').trim();
  if (OFFICIAL_CATEGORIES_SET.has(trimmed)) return trimmed;
  const normalizedKey = trimmed
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
  return CATEGORY_ALIASES.get(normalizedKey) || 'Casa & Cozinha';
}

const CATEGORY_SEARCH_TARGETS = [
  { category: 'Casa & Cozinha', term: 'potes-hermeticos-vidro-cozinha' },
  { category: 'Eletroportáteis', term: 'air-fryer-4l-digital' },
  { category: 'Infantil & Bebês', term: 'lenco-umedecido-fralda-bebe' },
  { category: 'Casa & Cozinha', term: 'organizador-geladeira-armario-acrilico' },
  { category: 'Beleza & Saúde', term: 'escova-secadora-rotativa' },
  { category: 'Casa & Cozinha', term: 'garrafa-termica-inox-1l' },
];

const OFF_BRAND_PATTERN =
  /\b(furadeira|parafusadeira|serra|esmerilhadeira|lixadeira|martelete|solda|inversora|multimetro|osciloscopio|compressor|chave\s+de\s+impacto|chave\s+catraca|soquete|torquimetro|automotivo|amortecedor|embreagem|carburador|pastilha\s+de\s+freio|pneu)\b/i;

export function isOffBrandCandidate(title) {
  const norm = normalizeTitleForDedupe(title);
  return OFF_BRAND_PATTERN.test(norm);
}

const NOISE_QUERY_PARAMS = new Set([
  'polycard_client',
  'tracking_id',
  'pdp_filters',
  'searchVariation',
  'position',
  'type',
  'wid',
  'sid',
  'deal_print_id',
  'promotion_type',
  'is_advertising',
  'ad_domain',
  'ad_position',
  'ad_click_id',
  'utm_source',
  'utm_medium',
  'utm_campaign',
]);

function loadEnvFiles() {
  for (const fileName of ['.env.local', '.env']) {
    const envPath = path.join(ROOT_DIR, fileName);
    if (!fs.existsSync(envPath)) continue;
    const content = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
}

function parseArgs(argv) {
  const args = {
    dryRun: false,
    loop: false,
    limit: Number.parseInt(process.env.AUTO_PUBLISH_LIMIT || '8', 10) || 8,
    syncLimit: Number.parseInt(process.env.AUTO_SYNC_LIMIT || '25', 10) || 25,
    storeSlug: (process.env.CLARICE_STORE_SLUG || 'clarice').trim().toLowerCase(),
  };

  for (const arg of argv) {
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--loop') args.loop = true;
    else if (arg.startsWith('--limit=')) {
      const n = Number.parseInt(arg.slice('--limit='.length), 10);
      if (Number.isFinite(n) && n >= 0) args.limit = n;
    } else if (arg.startsWith('--sync-limit=')) {
      const n = Number.parseInt(arg.slice('--sync-limit='.length), 10);
      if (Number.isFinite(n) && n >= 0) args.syncLimit = n;
    } else if (arg.startsWith('--store=')) {
      const slug = arg.slice('--store='.length).trim().toLowerCase();
      if (slug) args.storeSlug = slug;
    }
  }

  return args;
}

function writeLog(level, message) {
  const timestamp = new Date().toISOString();
  const line = `[${timestamp}] [${level}] ${message}`;
  if (level === 'ERROR') console.error(line);
  else if (level === 'WARN') console.warn(line);
  else console.log(line);

  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(LOG_FILE, `${line}\n`, 'utf8');
  } catch {
    // Ignora falha de escrita de log em ambiente somente-leitura
  }
}

export function normalizeTitleForDedupe(title) {
  return String(title || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const CORE_STOPWORDS = new Set([
  'com', 'sem', 'para', 'por', 'que', 'uma', 'uns', 'umas', 'das', 'dos',
  'kit', 'jogo', 'conjunto', 'peca', 'unid', 'unidade', 'un', 'pc', 'pcs',
  'novo', 'nova', 'original', 'oferta', 'promocao', 'frete', 'gratis',
  'preto', 'preta', 'branco', 'branca', 'cinza', 'azul', 'rosa', 'verde',
  'vermelho', 'vermelha', 'prata', 'dourado', 'transparente', 'cor',
  'bivolt', 'pro', 'max', 'plus', 'mini', 'ultra', 'digital', 'grande',
  'pequeno', 'medio', 'multiuso', 'empilhavel',
]);

const MEASURE_VOLUME_RE =
  /\b\d+(?:[.,]\d+)?\s*(?:ml|l|lt|litro|litros|g|gr|kg|mg|v|w|kw|mah|ah|cm|mm|m|pol)\b/gi;

const IRREGULAR_PLURALS = new Map([
  ['potes', 'pote'],
  ['kits', 'kit'],
  ['conjuntos', 'conjunto'],
  ['organizadores', 'organizador'],
  ['jogos', 'jogo'],
  ['unidades', 'unidade'],
  ['pecas', 'peca'],
  ['litros', 'litro'],
  ['cestos', 'cesto'],
  ['frascos', 'frasco'],
  ['copos', 'copo'],
  ['pratos', 'prato'],
  ['tampas', 'tampa'],
  ['divisorias', 'divisoria'],
  ['garrafas', 'garrafa'],
  ['panelas', 'panela'],
  ['lencos', 'lenco'],
  ['fraldas', 'fralda'],
  ['escovas', 'escova'],
  ['gavetas', 'gaveta'],
  ['armarios', 'armario'],
  ['alimentos', 'alimento'],
  ['latas', 'lata'],
  ['frutas', 'fruta'],
  ['verduras', 'verdura'],
  ['acessorios', 'acessorio'],
]);

function normalizeSimplePlural(token) {
  if (!token) return '';
  const mapped = IRREGULAR_PLURALS.get(token);
  if (mapped) return mapped;
  if (token.length >= 6 && token.endsWith('ores')) return token.slice(0, -2);
  if (token.length >= 6 && token.endsWith('res')) return token.slice(0, -2);
  if (token.length >= 5 && token.endsWith('ns')) return `${token.slice(0, -2)}m`;
  if (
    token.length >= 5 &&
    /(?:as|es|os)$/.test(token) &&
    !/(?:ss|us|is)$/.test(token)
  ) {
    return token.slice(0, -1);
  }
  return token;
}

export function extractCoreKeywords(title) {
  const withoutMeasures = normalizeTitleForDedupe(
    String(title || '').replace(MEASURE_VOLUME_RE, ' ')
  );
  const rawTokens = withoutMeasures.split(' ');
  const seen = new Set();
  const keywords = [];

  for (const raw of rawTokens) {
    if (!raw || /^\d+$/.test(raw) || /^\d+[a-z]*$/.test(raw)) continue;
    const token = normalizeSimplePlural(raw);
    if (token.length < 3 || CORE_STOPWORDS.has(token) || CORE_STOPWORDS.has(raw)) continue;
    if (!seen.has(token)) {
      seen.add(token);
      keywords.push(token);
    }
  }
  return keywords;
}

export function areTitlesTooSimilar(titleA, titleB) {
  const tokensA = new Set(extractCoreKeywords(titleA));
  const tokensB = new Set(extractCoreKeywords(titleB));
  if (tokensA.size === 0 || tokensB.size === 0) return false;

  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap++;
  }

  const minSize = Math.min(tokensA.size, tokensB.size);
  const overlapRatio = minSize > 0 ? overlap / minSize : 0;
  // Evita dois itens parecidos no mesmo lote (>= 45% das palavras-chave ou >= 2 palavras centrais idênticas)
  return overlapRatio >= 0.45 || overlap >= 2;
}

export function selectDiverseCandidates(poolsByCategory, limit) {
  const pools = poolsByCategory.map((pool) => [...pool]).filter((pool) => pool.length > 0);
  if (pools.length === 0 || limit <= 0) {
    return { selected: [], skippedSimilar: 0 };
  }

  // Agrupa corretamente por categoria oficial e intercala em round-robin entre categorias
  const buckets = new Map();
  for (const pool of pools) {
    for (const item of pool) {
      const cat = normalizeOfficialCategory(item.category);
      if (!buckets.has(cat)) buckets.set(cat, []);
      buckets.get(cat).push({ ...item, category: cat });
    }
  }

  const distinctCategories = buckets.size;
  const categoryQueues = Array.from(buckets.values());
  const interleaved = [];
  let addedInRound = true;
  while (addedInRound) {
    addedInRound = false;
    for (const q of categoryQueues) {
      if (q.length > 0) {
        interleaved.push(q.shift());
        addedInRound = true;
      }
    }
  }

  const perCategoryCap =
    distinctCategories > 1
      ? Math.max(1, Math.ceil(limit / distinctCategories))
      : limit;

  const selected = [];
  const deferred = [];
  const categoryCounts = new Map();
  let skippedSimilar = 0;

  const pickCandidate = (candidate, enforceConsecutive, enforceCategoryCap, countSkip) => {
    const lastSelected = selected[selected.length - 1];
    const sameCategoryAsPrev =
      distinctCategories > 1 && lastSelected && lastSelected.category === candidate.category;
    const catCount = categoryCounts.get(candidate.category) || 0;
    const exceedsCategoryCap = distinctCategories > 1 && catCount >= perCategoryCap;

    const isSimilarToAny = selected.some(
      (s) =>
        areTitlesTooSimilar(candidate.title, s.title) ||
        (candidate.imageUrl && s.imageUrl && candidate.imageUrl === s.imageUrl)
    );

    if (isSimilarToAny) {
      if (countSkip) skippedSimilar++;
      return { picked: false, droppedSimilar: true };
    }
    if ((enforceConsecutive && sameCategoryAsPrev) || (enforceCategoryCap && exceedsCategoryCap)) {
      return { picked: false, droppedSimilar: false };
    }

    selected.push(candidate);
    categoryCounts.set(candidate.category, catCount + 1);
    return { picked: true, droppedSimilar: false };
  };

  // Passada 1: respeita teto por categoria, alternância consecutiva e baixa similaridade
  for (const candidate of interleaved) {
    if (selected.length >= limit) break;
    const res = pickCandidate(candidate, true, true, true);
    if (!res.picked && !res.droppedSimilar) {
      deferred.push(candidate);
    }
  }

  // Passada 2: ainda respeita teto por categoria caso alguma categoria tenha itens não similares
  if (selected.length < limit) {
    const remaining = [];
    for (const candidate of deferred) {
      if (selected.length >= limit) break;
      const res = pickCandidate(candidate, false, true, true);
      if (!res.picked && !res.droppedSimilar) {
        remaining.push(candidate);
      }
    }
    // Passada 3: apenas se outras categorias esgotaram, permite completar até limit sem clones
    if (selected.length < limit) {
      for (const candidate of remaining) {
        if (selected.length >= limit) break;
        pickCandidate(candidate, false, false, true);
      }
    }
  }

  return { selected, skippedSimilar };
}

export function extractMlbId(value) {
  const match = String(value || '').toUpperCase().match(/MLB-?(\d{6,14})/);
  return match ? `MLB-${match[1]}` : '';
}

export function canonicalizeUrlForDedupe(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '').toLowerCase();
  } catch {
    return trimmed.toLowerCase();
  }
}

export function applyAffiliateParams(rawUrl, { mattWord, mattTool }) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';

  // Links curtos oficiais já carregam rastreamento próprio e não devem ser alterados
  if (/^https?:\/\/(?:meli\.la|mercadolivre\.com\/sec|shope\.ee|s\.shopee\.com\.br)\//i.test(trimmed)) {
    return trimmed.split('#')[0];
  }

  try {
    const parsed = new URL(trimmed);
    const isMl = /mercadolivre\.com\.br|mercadolibre\.com/i.test(parsed.hostname);
    if (!isMl) return trimmed;

    for (const noiseKey of NOISE_QUERY_PARAMS) {
      parsed.searchParams.delete(noiseKey);
    }
    parsed.hash = '';

    if (mattWord && !parsed.searchParams.get('matt_word')) {
      parsed.searchParams.set('matt_word', mattWord);
    }
    if (mattTool && !parsed.searchParams.get('matt_tool')) {
      parsed.searchParams.set('matt_tool', mattTool);
    }

    return parsed.toString();
  } catch {
    return trimmed;
  }
}

function cleanEdgeLockFiles(profileDir) {
  if (!fs.existsSync(profileDir)) return;
  try {
    for (const entry of fs.readdirSync(profileDir)) {
      if (entry.startsWith('Singleton') || entry === 'lockfile') {
        fs.rmSync(path.join(profileDir, entry), { force: true });
      }
    }
  } catch {
    // ignore lock cleanup failure
  }
}

async function openEdgeBrowserContext() {
  const profileDir = path.join(ROOT_DIR, '.edge-ml-profile');
  cleanEdgeLockFiles(profileDir);

  try {
    return await chromium.launchPersistentContext(profileDir, {
      channel: 'msedge',
      headless: false,
      viewport: { width: 1280, height: 800 },
      args: [
        '--disable-blink-features=AutomationControlled',
        '--window-position=-32000,-32000',
        '--no-sandbox',
      ],
    });
  } catch {
    const browser = await chromium.launch({
      headless: true,
      args: ['--disable-blink-features=AutomationControlled'],
    });
    const ctx = await browser.newContext({
      locale: 'pt-BR',
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    });
    const origClose = ctx.close.bind(ctx);
    ctx.close = async () => {
      await origClose().catch(() => { });
      await browser.close().catch(() => { });
    };
    return ctx;
  }
}

async function getOptionalMlOAuthToken() {
  const clientId = process.env.ML_CLIENT_ID;
  const clientSecret = process.env.ML_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;

  try {
    const res = await fetch('https://api.mercadolibre.com/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.access_token || null;
  } catch {
    return null;
  }
}

async function checkItemViaPublicApi(mlbDigits, mlToken) {
  if (!mlbDigits) return { success: false };
  try {
    const headers = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      Accept: 'application/json',
    };
    if (mlToken) headers.Authorization = `Bearer ${mlToken}`;

    const res = await fetch(`https://api.mercadolibre.com/items/MLB${mlbDigits}`, {
      headers,
      signal: AbortSignal.timeout(2500),
    });

    if (res.status === 404) {
      return {
        success: true,
        source: 'api',
        isPaused: true,
        isOutOfStock: true,
        currentPrice: 0,
        originalPrice: 0,
        reason: 'Anúncio removido (HTTP 404)',
      };
    }

    if (res.status === 200) {
      const json = await res.json();
      return {
        success: true,
        source: 'api',
        isPaused: json.status !== 'active',
        isOutOfStock: (json.available_quantity ?? 0) <= 0,
        currentPrice: Number(json.price ?? 0),
        originalPrice: Number(json.original_price || json.base_price || json.price || 0),
      };
    }

    return { success: false, status: res.status };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

async function inspectItemViaPage(page, item) {
  const digits = String(item.mlb_id || '').replace(/\D/g, '');
  const url =
    item.affiliate_url && item.affiliate_url.startsWith('http')
      ? item.affiliate_url
      : digits.length <= 8
        ? `https://www.mercadolivre.com.br/p/MLB${digits}`
        : `https://produto.mercadolivre.com.br/MLB-${digits}`;

  try {
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 12000 });
    if (response && response.status() === 404) {
      return {
        success: true,
        source: 'playwright',
        isPaused: true,
        isOutOfStock: true,
        currentPrice: 0,
        originalPrice: 0,
        reason: 'Página retornou 404',
      };
    }

    await page.waitForTimeout(600);

    const data = await page.evaluate(() => {
      const text = document.body?.innerText || '';
      const title = document.title || '';

      if (!text.trim() && !title.trim()) {
        return { challenge: true };
      }

      const isPaused =
        text.includes('Anúncio pausado') ||
        text.includes('Publicação pausada') ||
        text.includes('Finalizada') ||
        text.includes('Este anúncio foi pausado') ||
        text.includes('Ops! Esse anúncio') ||
        text.includes('Parece que esta página não existe');

      const isOutOfStock =
        text.includes('Estoque esgotado') ||
        text.includes('Não temos estoque') ||
        text.includes('Sem estoque');

      const prevPriceEl = document.querySelector(
        's .andes-money-amount__fraction, .andes-money-amount--previous .andes-money-amount__fraction, .ui-pdp-price__original-value .andes-money-amount__fraction'
      );
      const currentPriceEl = document.querySelector(
        '.ui-pdp-price__second-line .andes-money-amount__fraction, .poly-price__current .andes-money-amount__fraction, .andes-money-amount:not(.andes-money-amount--previous) .andes-money-amount__fraction'
      );
      const currentCentsEl = document.querySelector(
        '.ui-pdp-price__second-line .andes-money-amount__cents, .poly-price__current .andes-money-amount__cents'
      );

      const parseBRL = (t) => {
        if (!t) return 0;
        const cleaned = t.replace(/[^\d.,]/g, '').trim();
        if (!cleaned) return 0;
        if (cleaned.includes('.') && cleaned.includes(',')) {
          return parseFloat(cleaned.replace(/\./g, '').replace(',', '.'));
        }
        if (cleaned.includes(',')) {
          return parseFloat(cleaned.replace(',', '.'));
        }
        if (cleaned.includes('.')) {
          const parts = cleaned.split('.');
          if (parts[1]?.length === 3) return parseFloat(cleaned.replace(/\./g, ''));
        }
        return parseFloat(cleaned) || 0;
      };

      const fraction = parseBRL(currentPriceEl?.textContent);
      const cents = currentCentsEl?.textContent
        ? parseInt(currentCentsEl.textContent.replace(/\D/g, ''), 10) / 100
        : 0;
      const currentPrice = fraction ? fraction + (Number.isNaN(cents) ? 0 : cents) : 0;
      const originalPrice = parseBRL(prevPriceEl?.textContent) || currentPrice;

      return {
        challenge: false,
        isPaused,
        isOutOfStock,
        currentPrice,
        originalPrice,
      };
    });

    if (data.challenge) {
      return { success: false, source: 'playwright', error: 'Página vazia/antibot' };
    }

    return {
      success: true,
      source: 'playwright',
      isPaused: data.isPaused,
      isOutOfStock: data.isOutOfStock,
      currentPrice: data.currentPrice,
      originalPrice: data.originalPrice,
    };
  } catch (err) {
    return { success: false, source: 'playwright', error: err.message };
  }
}

async function syncExistingProducts(supabase, activeProducts, args, affiliateConfig, mlToken, sharedContext) {
  const stats = {
    checked: 0,
    priceUpdated: 0,
    unavailable: 0,
    unchanged: 0,
    skippedErrors: 0,
  };

  if (args.syncLimit <= 0 || activeProducts.length === 0) {
    return stats;
  }

  // Seleciona lote rotativo de produtos ativos para manter o ciclo rápido
  const mlActive = activeProducts.filter(
    (p) => !p.marketplace || p.marketplace === 'mercadolivre'
  );
  if (mlActive.length === 0) return stats;

  const cycleSlot = Math.floor(Date.now() / TWO_HOURS_MS);
  const startIdx = (cycleSlot * args.syncLimit) % mlActive.length;
  const batch = [];
  for (let i = 0; i < Math.min(args.syncLimit, mlActive.length); i++) {
    batch.push(mlActive[(startIdx + i) % mlActive.length]);
  }

  writeLog(
    'INFO',
    `Etapa 1 (Sync): Rechecando ${batch.length} de ${mlActive.length} produtos ativos (início índice ${startIdx})...`
  );

  let syncPage = null;
  const results = new Map();
  const needingBrowser = [];

  for (let i = 0; i < batch.length; i += 10) {
    const chunk = batch.slice(i, i + 10);
    await Promise.all(
      chunk.map(async (item) => {
        const digits = String(item.mlb_id || '').replace(/\D/g, '');
        const apiRes = await checkItemViaPublicApi(digits, mlToken);
        if (apiRes.success) {
          results.set(item.id, apiRes);
        } else {
          needingBrowser.push(item);
        }
      })
    );
  }

  if (needingBrowser.length > 0 && sharedContext) {
    syncPage = await sharedContext.newPage();
    await syncPage.route('**/*.{png,jpg,jpeg,webp,gif,svg,css,woff,woff2}', (route) => {
      route.abort().catch(() => { });
    });

    try {
      for (const item of needingBrowser) {
        const res = await inspectItemViaPage(syncPage, item);
        results.set(item.id, res);
      }
    } finally {
      await syncPage.close().catch(() => { });
    }
  }

  for (const item of batch) {
    stats.checked++;
    const res = results.get(item.id);
    if (!res || !res.success) {
      stats.skippedErrors++;
      continue;
    }

    const newCurrent = Number(res.currentPrice || 0);
    const newOriginal = Number(res.originalPrice || newCurrent || 0);
    const unavailableReason = res.isPaused
      ? res.reason || 'Anúncio pausado/encerrado no Mercado Livre'
      : res.isOutOfStock
        ? 'Estoque esgotado no Mercado Livre'
        : newCurrent <= 0
          ? 'Preço indisponível ou anúncio fora do ar'
          : null;

    if (unavailableReason) {
      if (args.dryRun) {
        writeLog(
          'INFO',
          `[DRY-RUN] [INDISPONÍVEL] "${item.title.slice(0, 50)}" (${item.mlb_id}) -> status='inativo', active=false | Motivo: ${unavailableReason}`
        );
        stats.unavailable++;
      } else {
        const { error: updErr } = await supabase
          .from('produtos_clarice')
          .update({ status: 'inativo', active: false })
          .eq('id', item.id);

        if (updErr) {
          writeLog('WARN', `Falha ao desativar ${item.mlb_id}: ${updErr.message}`);
        } else {
          writeLog(
            'INFO',
            `[INDISPONÍVEL] "${item.title.slice(0, 50)}" (${item.mlb_id}) desativado | Motivo: ${unavailableReason}`
          );
          stats.unavailable++;
        }
      }
      continue;
    }

    const oldCurrent = Number(item.current_price || 0);
    const oldOriginal = Number(item.original_price || 0);
    const priceChanged =
      Math.abs(oldCurrent - newCurrent) > 0.05 ||
      (newOriginal > 0 && Math.abs(oldOriginal - newOriginal) > 0.05);

    const safeAffiliateUrl = applyAffiliateParams(item.affiliate_url, affiliateConfig);
    const linkNeedsCleanup = Boolean(safeAffiliateUrl && safeAffiliateUrl !== item.affiliate_url);

    if (priceChanged || linkNeedsCleanup) {
      const effectiveOriginal = newOriginal > newCurrent ? newOriginal : newCurrent;
      const discountPercent =
        effectiveOriginal > newCurrent
          ? Math.round(((effectiveOriginal - newCurrent) / effectiveOriginal) * 100)
          : 0;

      if (args.dryRun) {
        writeLog(
          'INFO',
          `[DRY-RUN] [PREÇO ATUALIZADO] "${item.title.slice(0, 45)}" | R$ ${oldCurrent.toFixed(2)} -> R$ ${newCurrent.toFixed(2)} (${discountPercent}% OFF)`
        );
        stats.priceUpdated++;
      } else {
        const { error: updErr } = await supabase
          .from('produtos_clarice')
          .update({
            current_price: newCurrent,
            original_price: effectiveOriginal,
            discount_percent: discountPercent,
            affiliate_url: safeAffiliateUrl || item.affiliate_url,
          })
          .eq('id', item.id);

        if (updErr) {
          writeLog('WARN', `Falha ao atualizar preço de ${item.mlb_id}: ${updErr.message}`);
        } else {
          writeLog(
            'INFO',
            `[PREÇO ATUALIZADO] "${item.title.slice(0, 45)}" | R$ ${oldCurrent.toFixed(2)} -> R$ ${newCurrent.toFixed(2)} (${discountPercent}% OFF)`
          );
          stats.priceUpdated++;
        }
      }
    } else {
      stats.unchanged++;
    }
  }

  return stats;
}

async function extractOffersFromPage(page, targetUrl, categoryName) {
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(2500);
  await page.evaluate(() => window.scrollBy(0, 1400));
  await page.waitForTimeout(1500);

  const items = await page.evaluate(() => {
    function parseBRL(str) {
      if (!str) return 0;
      const cleaned = str.replace(/[^\d.,]/g, '').trim();
      if (!cleaned) return 0;
      if (cleaned.includes('.') && cleaned.includes(',')) {
        return parseFloat(cleaned.replace(/\./g, '').replace(',', '.'));
      }
      if (cleaned.includes(',')) {
        return parseFloat(cleaned.replace(',', '.'));
      }
      if (cleaned.includes('.')) {
        const parts = cleaned.split('.');
        if (parts[1]?.length === 3) return parseFloat(cleaned.replace(/\./g, ''));
        return parseFloat(cleaned);
      }
      return parseFloat(cleaned);
    }

    const cards = Array.from(
      document.querySelectorAll('.poly-card, .promotion-item, .ui-search-layout__item, [class*="poly-card"]')
    );
    const collected = [];
    for (const card of cards.slice(0, 60)) {
      const links = Array.from(card.querySelectorAll('a[href]'));
      let href = '';
      for (const a of links) {
        const h = (a.getAttribute('href') || a.href || '').trim();
        if (!h || h.includes('mlstatic.com') || /\.(webp|jpg|jpeg|png|gif)($|\?)/i.test(h)) continue;
        if (h.includes('mercadolivre.com.br') && (h.includes('MLB') || h.includes('/p/MLB'))) {
          href = h;
          break;
        }
      }
      if (!href) continue;

      const titleEl = card.querySelector('.poly-component__title, a.poly-component__title, .ui-search-item__title, a[title]');
      const title = (titleEl?.textContent || titleEl?.getAttribute('title') || '').trim();
      const prevEl = card.querySelector('s .andes-money-amount__fraction, .andes-money-amount--previous .andes-money-amount__fraction');
      const priceEl = card.querySelector('.poly-price__current .andes-money-amount__fraction, .andes-money-amount:not(.andes-money-amount--previous) .andes-money-amount__fraction');
      const centsEl = card.querySelector('.poly-price__current .andes-money-amount__cents');
      const imgEl = card.querySelector('img');

      let currentPrice = parseBRL(priceEl?.textContent);
      if (centsEl) {
        const cents = parseFloat((centsEl.textContent || '0').replace(/\D/g, '')) / 100;
        if (!Number.isNaN(cents)) currentPrice += cents;
      }
      const originalPrice = parseBRL(prevEl?.textContent) || currentPrice;
      const imageUrl = (imgEl?.getAttribute('data-src') || imgEl?.getAttribute('src') || '')
        .replace(/^http:\/\//i, 'https://')
        .replace(/-I\.jpg$/i, '-O.jpg');

      if (title.length >= 5 && currentPrice > 0 && imageUrl.startsWith('http')) {
        collected.push({ href, title, currentPrice, originalPrice, imageUrl });
      }
    }
    return collected;
  });

  return items.map((item) => {
    const discountPercent =
      item.originalPrice > item.currentPrice
        ? Math.round(((item.originalPrice - item.currentPrice) / item.originalPrice) * 100)
        : 0;
    return {
      mlbId: extractMlbId(item.href),
      title: item.title,
      currentPrice: item.currentPrice,
      originalPrice: item.originalPrice,
      discountPercent,
      installmentsText: 'À vista no Pix ou cartão',
      imageUrl: item.imageUrl,
      rawUrl: item.href,
      category: categoryName,
      freeShipping: true,
      isFull: false,
      marketplace: 'mercadolivre',
    };
  });
}

async function fetchCandidateDeals(categoryTarget, mlToken, sharedContext) {
  const url = `https://api.mercadolibre.com/sites/MLB/search?q=${encodeURIComponent(
    categoryTarget.term
  )}&limit=15`;
  const headers = {
    Accept: 'application/json',
    'User-Agent': 'ClariceAchadinhosBot/2.0',
  };
  if (mlToken) headers.Authorization = `Bearer ${mlToken}`;

  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const json = await res.json();
      const results = Array.isArray(json?.results) ? json.results : [];
      if (results.length > 0) {
        return results
          .filter((item) => item && item.id && item.title && Number(item.price) > 0 && item.permalink)
          .map((item) => {
            const currentPrice = Number(item.price);
            const originalPrice =
              Number(item.original_price) > currentPrice ? Number(item.original_price) : currentPrice;
            const discountPercent =
              originalPrice > currentPrice
                ? Math.round(((originalPrice - currentPrice) / originalPrice) * 100)
                : 0;
            const imageUrl = String(item.thumbnail || '')
              .replace(/^http:\/\//i, 'https://')
              .replace(/-I\.jpg$/i, '-O.jpg');

            return {
              mlbId: extractMlbId(item.id),
              title: String(item.title).trim(),
              currentPrice,
              originalPrice,
              discountPercent,
              installmentsText: item.installments?.quantity
                ? `${item.installments.quantity}x de R$ ${Number(item.installments.amount || 0)
                  .toFixed(2)
                  .replace('.', ',')}`
                : 'À vista no Pix ou cartão',
              imageUrl,
              rawUrl: String(item.permalink).trim(),
              category: categoryTarget.category,
              freeShipping: Boolean(item.shipping?.free_shipping),
              isFull: item.shipping?.logistic_type === 'fulfillment',
              marketplace: 'mercadolivre',
            };
          });
      }
    }
  } catch {
    // Segue para fallback com Edge persistente
  }

  if (!sharedContext) return [];
  const searchSlug = categoryTarget.term
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const targetUrl = `https://lista.mercadolivre.com.br/${searchSlug}/ofertas`;
  const page = await sharedContext.newPage();
  try {
    const deals = await extractOffersFromPage(page, targetUrl, categoryTarget.category);
    if (deals.length > 0) return deals;
    return await extractOffersFromPage(
      page,
      `https://lista.mercadolivre.com.br/${searchSlug}`,
      categoryTarget.category
    );
  } finally {
    await page.close().catch(() => { });
  }
}

function loadOptionalSeedQueue() {
  const queuePath = path.join(__dirname, 'achadinhos-queue.json');
  if (!fs.existsSync(queuePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && item.title && Number(item.currentPrice) > 0 && (item.rawUrl || item.affiliateUrl))
      .map((item) => ({
        mlbId: extractMlbId(item.mlbId || item.rawUrl || item.affiliateUrl),
        title: String(item.title).trim(),
        currentPrice: Number(item.currentPrice),
        originalPrice: Number(item.originalPrice) || Number(item.currentPrice),
        discountPercent: Number(item.discountPercent) || 0,
        installmentsText: String(item.installmentsText || 'À vista'),
        imageUrl: String(item.imageUrl || ''),
        rawUrl: String(item.rawUrl || item.affiliateUrl).trim(),
        category: normalizeOfficialCategory(item.category),
        freeShipping: Boolean(item.freeShipping),
        isFull: Boolean(item.isFull),
        marketplace: String(item.marketplace || 'mercadolivre'),
      }));
  } catch (err) {
    writeLog('WARN', `Falha ao ler scripts/achadinhos-queue.json: ${err.message}`);
    return [];
  }
}

async function resolveStoreAffiliateConfig(supabase, storeSlug) {
  const envWord = (process.env.ML_MATT_WORD || process.env.ML_AFFILIATE_TAG || '').trim();
  const envTool = (process.env.ML_MATT_TOOL || '').trim();

  const { data, error } = await supabase
    .from('lojas_afiliados')
    .select('*')
    .eq('slug', storeSlug)
    .maybeSingle();

  if (error) {
    writeLog('WARN', `Não foi possível ler lojas_afiliados (${storeSlug}): ${error.message}`);
  }

  const secretParts = String(data?.shopee_secret || '').split('|');
  const dbWord = String(data?.ml_affiliate_tag || secretParts[0] || '').trim();
  const dbTool = String(data?.ml_matt_tool || secretParts[1] || '').trim();

  return {
    mattWord: envWord || dbWord,
    mattTool: envTool || dbTool,
  };
}

async function runCycle(args) {
  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    writeLog(
      'ERROR',
      'Variáveis VITE_SUPABASE_URL/SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY são obrigatórias no .env.local.'
    );
    process.exitCode = 1;
    return;
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  writeLog(
    'INFO',
    `Iniciando ciclo de 2h | loja="${args.storeSlug}" | limiteNovos=${args.limit} | limiteSync=${args.syncLimit} | dryRun=${args.dryRun}`
  );

  const affiliateConfig = await resolveStoreAffiliateConfig(supabase, args.storeSlug);
  writeLog(
    'INFO',
    `Configuração de afiliado carregada | matt_word=${affiliateConfig.mattWord || '(não definido)'} | matt_tool=${affiliateConfig.mattTool || '(não definido)'}`
  );

  const { data: existingRows, error: fetchErr } = await supabase
    .from('produtos_clarice')
    .select('id, mlb_id, title, affiliate_url, current_price, original_price, discount_percent, status, active, marketplace')
    .eq('loja_slug', args.storeSlug);

  if (fetchErr) {
    writeLog('ERROR', `Falha ao consultar produtos existentes: ${fetchErr.message}`);
    process.exitCode = 1;
    return;
  }

  const allRows = existingRows || [];
  const activeRows = allRows.filter((r) => r.status === 'ativo' && r.active !== false);
  writeLog(
    'INFO',
    `Vitrine "${args.storeSlug}": ${allRows.length} registros totais (${activeRows.length} ativos).`
  );

  const mlToken = await getOptionalMlOAuthToken();
  const sharedContext = await openEdgeBrowserContext();

  let syncStats = { checked: 0, priceUpdated: 0, unavailable: 0, unchanged: 0, skippedErrors: 0 };
  let publishedCount = 0;
  let skippedDuplicates = 0;
  let skippedSimilar = 0;
  let skippedOffBrand = 0;

  try {
    // Etapa 1: Sincronização de preço e disponibilidade dos itens já publicados
    syncStats = await syncExistingProducts(
      supabase,
      activeRows,
      args,
      affiliateConfig,
      mlToken,
      sharedContext
    );

    // Etapa 2: Coleta e publicação de novos achadinhos com rotação + filtro de diversidade
    if (args.limit > 0) {
      const knownMlbIds = new Set();
      const knownUrls = new Set();
      const knownTitles = new Set();

      for (const row of allRows) {
        const mlb = extractMlbId(row.mlb_id || row.affiliate_url);
        if (mlb) knownMlbIds.add(mlb);
        const canUrl = canonicalizeUrlForDedupe(row.affiliate_url);
        if (canUrl) knownUrls.add(canUrl);
        const normTitle = normalizeTitleForDedupe(row.title);
        if (normTitle) knownTitles.add(normTitle);
      }

      const poolsByCategory = [];
      const seedQueue = loadOptionalSeedQueue();
      if (seedQueue.length > 0) {
        poolsByCategory.push(seedQueue);
      }

      const cycleSlot = Math.floor(Date.now() / TWO_HOURS_MS) % CATEGORY_SEARCH_TARGETS.length;
      const desiredCategoryPools = Math.max(2, Math.min(3, args.limit));
      let populatedCategories = 0;

      for (let offset = 0; offset < CATEGORY_SEARCH_TARGETS.length; offset++) {
        if (populatedCategories >= desiredCategoryPools) break;
        const target = CATEGORY_SEARCH_TARGETS[(cycleSlot + offset) % CATEGORY_SEARCH_TARGETS.length];
        try {
          const found = await fetchCandidateDeals(target, mlToken, sharedContext);
          writeLog('INFO', `Etapa 2 (Coleta): ${found.length} candidatos em "${target.category}"`);
          if (found.length > 0) {
            const uniqueForCategory = [];
            for (const item of found) {
              if (isOffBrandCandidate(item.title)) {
                skippedOffBrand++;
                continue;
              }
              const taggedUrl = applyAffiliateParams(item.rawUrl, affiliateConfig);
              const mlbId = item.mlbId || extractMlbId(taggedUrl);
              const canUrl = canonicalizeUrlForDedupe(taggedUrl);
              const normTitle = normalizeTitleForDedupe(item.title);

              if (
                (mlbId && knownMlbIds.has(mlbId)) ||
                (canUrl && knownUrls.has(canUrl)) ||
                (normTitle && knownTitles.has(normTitle))
              ) {
                skippedDuplicates++;
                continue;
              }

              if (mlbId) knownMlbIds.add(mlbId);
              if (canUrl) knownUrls.add(canUrl);
              if (normTitle) knownTitles.add(normTitle);

              uniqueForCategory.push({
                ...item,
                mlbId: mlbId || `ML-${Date.now()}-${uniqueForCategory.length}`,
                taggedUrl,
              });
            }

            if (uniqueForCategory.length > 0) {
              poolsByCategory.push(uniqueForCategory);
              populatedCategories++;
            }
          }
        } catch (err) {
          writeLog('WARN', `Coleta falhou para "${target.category}": ${err.message}`);
        }
      }

      // Garante taggedUrl caso venha de achadinhos-queue.json
      const normalizedPools = poolsByCategory.map((pool) =>
        pool
          .map((item) => {
            if (item.taggedUrl) return item;
            const taggedUrl = applyAffiliateParams(item.rawUrl, affiliateConfig);
            const mlbId = item.mlbId || extractMlbId(taggedUrl);
            const canUrl = canonicalizeUrlForDedupe(taggedUrl);
            const normTitle = normalizeTitleForDedupe(item.title);
            if (
              (mlbId && knownMlbIds.has(mlbId)) ||
              (canUrl && knownUrls.has(canUrl)) ||
              (normTitle && knownTitles.has(normTitle))
            ) {
              skippedDuplicates++;
              return null;
            }
            if (mlbId) knownMlbIds.add(mlbId);
            if (canUrl) knownUrls.add(canUrl);
            if (normTitle) knownTitles.add(normTitle);
            return { ...item, mlbId, taggedUrl };
          })
          .filter(Boolean)
      );

      const diversityResult = selectDiverseCandidates(normalizedPools, args.limit);
      skippedSimilar = diversityResult.skippedSimilar;

      const publishStatus = (process.env.AUTO_PUBLISH_STATUS || 'ativo').trim();
      const toInsert = diversityResult.selected.map((item, idx) => ({
        loja_slug: args.storeSlug,
        mlb_id: item.mlbId || `ML-${Date.now()}-${idx}`,
        title: item.title,
        original_price: item.originalPrice,
        current_price: item.currentPrice,
        discount_percent: item.discountPercent,
        installments_text: item.installmentsText,
        image_url: item.imageUrl,
        affiliate_url: item.taggedUrl,
        category: normalizeOfficialCategory(item.category),
        free_shipping: item.freeShipping,
        is_full: item.isFull,
        rating: 4.8,
        reviews_count: 150,
        featured: false,
        status: publishStatus,
        active: publishStatus === 'ativo',
        marketplace: item.marketplace,
      }));

      if (toInsert.length > 0) {
        if (args.dryRun) {
          for (const row of toInsert) {
            writeLog(
              'INFO',
              `[DRY-RUN] [NOVO] "${row.title.slice(0, 60)}" | R$ ${row.current_price.toFixed(2)} | ${row.category} | ${row.affiliate_url}`
            );
          }
          publishedCount = toInsert.length;
        } else {
          const { data: inserted, error: insertErr } = await supabase
            .from('produtos_clarice')
            .insert(toInsert)
            .select('id, mlb_id, title, category, current_price');

          if (insertErr) {
            writeLog('ERROR', `Erro ao inserir produtos no Supabase: ${insertErr.message}`);
            process.exitCode = 1;
          } else {
            for (const saved of inserted || []) {
              writeLog(
                'INFO',
                `[PUBLICADO] "${String(saved.title).slice(0, 60)}" | R$ ${Number(saved.current_price || 0).toFixed(2)} | ${saved.category} (${saved.mlb_id})`
              );
            }
            publishedCount = (inserted || []).length;
          }
        }
      }
    }
  } finally {
    await sharedContext.close().catch(() => { });
  }

  writeLog(
    'INFO',
    `Resumo do ciclo${args.dryRun ? ' (DRY-RUN)' : ''}: Publicados=${publishedCount} | Preços atualizados=${syncStats.priceUpdated} | Indisponíveis/pausados=${syncStats.unavailable} | Ignorados/duplicados=${skippedDuplicates} | Filtrados por similaridade=${skippedSimilar} | Fora do nicho=${skippedOffBrand} (Rechecados=${syncStats.checked}, Mantidos=${syncStats.unchanged}, Falhas rede/antibot=${syncStats.skippedErrors})`
  );
}

async function main() {
  loadEnvFiles();
  const args = parseArgs(process.argv.slice(2));

  await runCycle(args);

  if (args.loop) {
    writeLog('INFO', 'Modo --loop ativo: próximo ciclo em 2 horas.');
    setInterval(() => {
      runCycle(args).catch((err) => writeLog('ERROR', `Erro no ciclo agendado: ${err.message}`));
    }, TWO_HOURS_MS);
  }
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  main().catch((err) => {
    writeLog('ERROR', `Erro fatal: ${err.message}`);
    process.exit(1);
  });
}
