import { createClient } from '@supabase/supabase-js';

export const config = {
  maxDuration: 30,
};

const DEFAULT_ICONS = [
  {
    src: '/icons/icon-192x192.png',
    sizes: '192x192',
    type: 'image/png',
    purpose: 'any',
  },
  {
    src: '/icons/icon-512x512.png',
    sizes: '512x512',
    type: 'image/png',
    purpose: 'any',
  },
  {
    src: '/icons/icon-maskable-512x512.png',
    sizes: '512x512',
    type: 'image/png',
    purpose: 'maskable',
  },
  {
    src: '/icons/icon-512x512-maskable.png',
    sizes: '512x512',
    type: 'image/png',
    purpose: 'maskable',
  },
  {
    src: '/apple-touch-icon.png',
    sizes: '180x180',
    type: 'image/png',
    purpose: 'any',
  },
];

function isValidHexColor(color) {
  return typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color.trim());
}

function buildManifestPayload(store) {
  const isCustomStore = Boolean(store && store.slug && store.slug !== 'clarice');
  const slug = isCustomStore ? String(store.slug).trim().toLowerCase() : 'clarice';
  const rawName = isCustomStore ? String(store.nome_loja || store.slug).trim() : 'Clarice Achadinhos';
  const shortName = rawName.length > 15 ? `${rawName.slice(0, 14).trim()}…` : rawName;
  const startUrl = isCustomStore ? `/?loja=${encodeURIComponent(slug)}` : '/';
  const themeColor =
    isCustomStore && isValidHexColor(store.cor_primaria) ? store.cor_primaria.trim() : '#0F172A';

  return {
    name: isCustomStore
      ? `${rawName} · Ofertas & Achados`
      : 'Clarice Achadinhos · Ofertas & Achados',
    short_name: isCustomStore ? shortName : 'Achadinhos',
    description: isCustomStore
      ? String(
          store.subtitulo ||
            `Os melhores achadinhos e ofertas selecionadas de ${rawName}.`
        )
      : 'Os melhores achadinhos e ofertas selecionadas da Shopee e Mercado Livre em um só app.',
    id: startUrl,
    start_url: startUrl,
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: themeColor,
    theme_color: themeColor,
    lang: 'pt-BR',
    dir: 'ltr',
    categories: ['shopping', 'lifestyle'],
    icons: DEFAULT_ICONS,
  };
}

function sendManifest(isFetch, res, manifest) {
  const body = JSON.stringify(manifest, null, 2);
  if (isFetch) {
    return new Response(body, {
      status: 200,
      headers: {
        'content-type': 'application/manifest+json; charset=utf-8',
        'cache-control': 'public, max-age=300',
      },
    });
  }
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  return res.status(200).send(body);
}

export default async function handler(req, res) {
  const isFetch = req && typeof req.headers?.get === 'function';

  let lojaSlug = '';
  try {
    if (req?.query?.loja) {
      lojaSlug = String(req.query.loja).trim().toLowerCase();
    } else if (req?.url) {
      const parsed = new URL(req.url, 'https://clariceachadinhos.vercel.app');
      lojaSlug = String(parsed.searchParams.get('loja') || '').trim().toLowerCase();
    }
  } catch {
    lojaSlug = '';
  }

  if (!lojaSlug || lojaSlug === 'clarice') {
    return sendManifest(isFetch, res, buildManifestPayload(null));
  }

  const supabaseUrl =
    process.env.VITE_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    'https://tuxvpzeciwxgxhmcrprt.supabase.co';
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    '';

  if (!supabaseUrl || !supabaseKey) {
    return sendManifest(isFetch, res, buildManifestPayload(null));
  }

  try {
    const supabase = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false },
    });

    const { data: store, error } = await supabase
      .from('lojas_afiliados')
      .select('slug, nome_loja, subtitulo, cor_primaria')
      .eq('slug', lojaSlug)
      .maybeSingle();

    if (error || !store) {
      return sendManifest(isFetch, res, buildManifestPayload(null));
    }

    return sendManifest(isFetch, res, buildManifestPayload(store));
  } catch {
    return sendManifest(isFetch, res, buildManifestPayload(null));
  }
}
