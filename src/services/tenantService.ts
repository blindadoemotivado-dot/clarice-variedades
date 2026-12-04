import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { getAdminAuthToken } from '@/lib/adminSession';
import {
  adminListAllStoresServerFn,
  createStoreServerFn,
  fetchPublicStoreServerFn,
  lojistaUpdateStoreBrandingServerFn,
} from './superAdminServerFn';
import {
  DEFAULT_CLARICE_STORE,
  type LojaAfiliado,
  type SubscriptionPlan,
  type SubscriptionStatus,
} from '@/types/tenant';

const LOCAL_STORAGE_KEY = 'clarice:saas:stores:v1';

function getLocalStores(): LojaAfiliado[] {
  if (typeof window === 'undefined') return [DEFAULT_CLARICE_STORE];
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return [DEFAULT_CLARICE_STORE];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {
    // fallback
  }
  return [DEFAULT_CLARICE_STORE];
}

export const PUBLIC_STORE_COLUMNS =
  'id, slug, nome_loja, subtitulo, cor_primaria, cor_destaque, logo_url, hero_mascote_url, whatsapp_vip_url, instagram_url, plano, status_assinatura, vencimento_em, dominio_customizado, whatsapp_contato, created_at';

function buildIsolatedFallbackStore(slug: string): LojaAfiliado {
  if (slug === 'clarice') return DEFAULT_CLARICE_STORE;
  const formattedName =
    slug === 'loja-demo'
      ? 'Achadinhos Demo FCIA'
      : slug
          .split('-')
          .filter(Boolean)
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(' ');
  return {
    id: `tenant-${slug}`,
    slug,
    nomeLoja: formattedName || slug,
    subtitulo: '',
    corPrimaria: '#0F172A',
    corDestaque: '#FFE600',
    logoUrl: undefined,
    heroMascoteUrl: undefined,
    bannerUrl: undefined,
    whatsappVipUrl: '',
    instagramUrl: '',
    plano: 'start',
    statusAssinatura: 'ativo',
  };
}

function saveLocalStores(stores: LojaAfiliado[]) {
  if (typeof window === 'undefined') return;
  try {
    const sanitized = stores.map((s) => ({
      ...s,
      ownerPassword: undefined,
      shopeeSecret: undefined,
      cpfCnpj: undefined,
      asaasCustomerId: undefined,
      asaasSubscriptionId: undefined,
      asaasPaymentUrl: undefined,
    }));
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // ignore
  }
}

export function mapRowToStore(row: any): LojaAfiliado {
  const isClarice = (row.slug || '').toLowerCase() === 'clarice';
  const rawSecret = row.shopee_secret || row.ml_affiliate_tag || '';
  let parsedTag = row.ml_affiliate_tag || rawSecret;
  let parsedTool = row.ml_matt_tool || row.mlMattTool || '';

  // Suporte a armazenamento composto tag|tool
  if (!parsedTool && typeof rawSecret === 'string' && rawSecret.includes('|')) {
    const parts = rawSecret.split('|');
    parsedTag = parts[0]?.trim() || '';
    parsedTool = parts[1]?.trim() || '';
  }

  return {
    id: row.id,
    slug: row.slug || 'clarice',
    nomeLoja: row.nome_loja || 'Clarice Achadinhos',
    subtitulo: row.subtitulo || '',
    corPrimaria: row.cor_primaria || '#0F172A',
    corDestaque: row.cor_destaque || '#FFE600',
    logoUrl: row.logo_url || (isClarice ? '/icons/icon-192x192.png' : undefined),
    heroMascoteUrl: (row.hero_mascote_url && row.hero_mascote_url !== '/brand/clarice-hero.png')
      ? row.hero_mascote_url
      : (row.banner_url || (isClarice ? '/og-image.png' : undefined)),
    bannerUrl: row.banner_url || ((row.hero_mascote_url && row.hero_mascote_url !== '/brand/clarice-hero.png') ? row.hero_mascote_url : undefined) || (isClarice ? '/og-image.png' : undefined),
    whatsappVipUrl: row.whatsapp_vip_url || '',
    instagramUrl: row.instagram_url || '',
    plano: (row.plano as SubscriptionPlan) || 'start',
    statusAssinatura: (row.status_assinatura as SubscriptionStatus) || 'ativo',
    vencimentoEm: row.vencimento_em || undefined,
    shopeeAppId: row.shopee_app_id || '',
    shopeeSecret: row.shopee_secret || '',
    mlAffiliateTag: parsedTag || '',
    mlMattTool: parsedTool || '',
    shopeeAffiliateId: row.shopee_affiliate_id || row.shopee_app_id || '',
    ownerEmail: row.owner_email || '',
    ownerPassword: row.owner_password || undefined,
    ownerUserId: row.owner_user_id || '',
    asaasCustomerId: row.asaas_customer_id || '',
    asaasSubscriptionId: row.asaas_subscription_id || '',
    asaasPaymentUrl: row.asaas_payment_url || '',
    dominioCustomizado: row.dominio_customizado || '',
    whatsappContato: row.whatsapp_contato || '',
    cpfCnpj: row.cpf_cnpj || '',
    createdAt: row.created_at || new Date().toISOString(),
  };
}

export interface ResolvePublicStoreResult {
  store: LojaAfiliado | null;
  notFound: boolean;
}

/**
 * Resolve de forma determinística a loja pública por slug (?loja= / /loja/:slug) ou domínio customizado.
 * Proibido fallback silencioso para 'clarice' quando um slug explícito não existe no banco.
 */
export async function resolvePublicStore(params: {
  slug?: string;
  domain?: string;
}): Promise<ResolvePublicStoreResult> {
  const cleanSlug = params.slug?.trim().toLowerCase();
  const cleanDomain = params.domain?.trim().toLowerCase();

  if (cleanSlug) {
    if (cleanSlug === 'clarice') {
      const clariceStore = await fetchStoreBySlug('clarice');
      return { store: clariceStore, notFound: false };
    }

    const localStores = getLocalStores();
    const matchedLocal = localStores.find((s) => s.slug === cleanSlug);

    if (!isSupabaseConfigured) {
      return matchedLocal
        ? { store: matchedLocal, notFound: false }
        : { store: null, notFound: true };
    }

    try {
      const srvRes = await fetchPublicStoreServerFn({ data: { slug: cleanSlug } });
      if (srvRes?.success && srvRes.store) {
        const store = mapRowToStore(srvRes.store);
        saveLocalStores([...localStores.filter((s) => s.slug !== cleanSlug), store]);
        return { store, notFound: false };
      }
    } catch {
      // fallback para consulta direta
    }

    for (const table of ['v_lojas_publicas', 'lojas_afiliados'] as const) {
      try {
        const { data, error } = await supabase
          .from(table)
          .select(PUBLIC_STORE_COLUMNS)
          .eq('slug', cleanSlug)
          .maybeSingle();

        if (!error) {
          if (data) {
            const store = mapRowToStore(data);
            saveLocalStores([...localStores.filter((s) => s.slug !== cleanSlug), store]);
            return { store, notFound: false };
          }
          return { store: null, notFound: true };
        }
      } catch {
        // tenta próxima tabela
      }
    }

    return matchedLocal
      ? { store: matchedLocal, notFound: false }
      : { store: null, notFound: true };
  }

  if (cleanDomain) {
    const storeByDomain = await fetchStoreByDomain(cleanDomain);
    if (storeByDomain) {
      return { store: storeByDomain, notFound: false };
    }
  }

  const defaultStore = await fetchStoreBySlug('clarice');
  return { store: defaultStore, notFound: false };
}

export async function fetchStoreBySlug(slug: string = 'clarice'): Promise<LojaAfiliado> {
  const cleanSlug = (slug || 'clarice').trim().toLowerCase();
  const localStores = getLocalStores();
  const matchedLocal = localStores.find((s) => s.slug === cleanSlug);

  if (!isSupabaseConfigured) {
    return matchedLocal || buildIsolatedFallbackStore(cleanSlug);
  }

  // 1. Tenta via Server Function pública segura (funciona independente de v_lojas_publicas ou RLS)
  try {
    const srvRes = await fetchPublicStoreServerFn({ data: { slug: cleanSlug } });
    if (srvRes?.success && srvRes.store) {
      const store = mapRowToStore(srvRes.store);
      const updated = [...localStores.filter((s) => s.slug !== cleanSlug), store];
      saveLocalStores(updated);
      return store;
    }
  } catch {
    // fallback para consulta direta ao Supabase
  }

  // 2. Fallback para v_lojas_publicas ou lojas_afiliados com colunas públicas
  for (const table of ['v_lojas_publicas', 'lojas_afiliados'] as const) {
    try {
      const { data, error } = await supabase
        .from(table)
        .select(PUBLIC_STORE_COLUMNS)
        .eq('slug', cleanSlug)
        .maybeSingle();

      if (!error && data) {
        const store = mapRowToStore(data);
        const updated = [...localStores.filter((s) => s.slug !== cleanSlug), store];
        saveLocalStores(updated);
        return store;
      }
    } catch (err) {
      console.warn(`[tenantService] Aviso ao buscar loja (${table}):`, err);
    }
  }

  return matchedLocal || buildIsolatedFallbackStore(cleanSlug);
}

export async function fetchStoreByDomain(domain: string): Promise<LojaAfiliado | null> {
  if (!domain) return null;
  const cleanDomain = domain.toLowerCase().trim();

  // 1. Checa local
  const localStores = getLocalStores();
  const matchedLocal = localStores.find((s) => s.dominioCustomizado?.toLowerCase().trim() === cleanDomain);
  if (matchedLocal) return matchedLocal;

  if (!isSupabaseConfigured) return null;

  try {
    const srvRes = await fetchPublicStoreServerFn({ data: { domain: cleanDomain } });
    if (srvRes?.success && srvRes.store) {
      const store = mapRowToStore(srvRes.store);
      saveLocalStores([...localStores.filter((s) => s.slug !== store.slug), store]);
      return store;
    }
  } catch {
    // fallback para consulta direta
  }

  for (const table of ['v_lojas_publicas', 'lojas_afiliados'] as const) {
    try {
      const { data, error } = await supabase
        .from(table)
        .select(PUBLIC_STORE_COLUMNS)
        .eq('dominio_customizado', cleanDomain)
        .maybeSingle();

      if (!error && data) {
        const store = mapRowToStore(data);
        saveLocalStores([...localStores.filter((s) => s.slug !== store.slug), store]);
        return store;
      }
    } catch (err) {
      console.warn(`[tenantService] Erro ao buscar por domínio customizado (${table}):`, err);
    }
  }

  return null;
}

export async function fetchStoreByOwnerEmail(email: string): Promise<LojaAfiliado | null> {
  if (!email) return null;
  const cleanEmail = email.toLowerCase().trim();

  // Se Supabase estiver configurado, busca a verdade remota prioritariamente para refletir pagamentos/bloqueios em tempo real
  if (isSupabaseConfigured) {
    try {
      const { data, error } = await supabase
        .from('lojas_afiliados')
        .select('*')
        .ilike('owner_email', cleanEmail)
        .maybeSingle();

      if (!error && data) {
        const store = mapRowToStore(data);
        const localStores = getLocalStores();
        saveLocalStores([...localStores.filter((s) => s.slug !== store.slug), store]);
        return store;
      }
    } catch (err) {
      console.warn('[tenantService] Erro ao buscar loja por e-mail do lojista no Supabase:', err);
    }
  }

  // Fallback local caso Supabase não esteja configurado ou ocorra erro de rede
  const localStores = getLocalStores();
  const matchedLocal = localStores.find((s) => s.ownerEmail?.toLowerCase().trim() === cleanEmail);
  return matchedLocal || null;
}

export async function listAllStores(): Promise<LojaAfiliado[]> {
  const localStores = getLocalStores();

  if (!isSupabaseConfigured) {
    return localStores;
  }

  try {
    const res = await adminListAllStoresServerFn({
      data: { authToken: getAdminAuthToken() },
    });

    if (res?.success && Array.isArray(res.stores) && res.stores.length > 0) {
      const stores = res.stores.map(mapRowToStore);
      saveLocalStores(stores);
      return stores;
    }
  } catch (err) {
    console.warn('[tenantService] Aviso ao listar lojas no Supabase:', err);
  }

  return localStores;
}

export async function createStore(input: {
  slug: string;
  nomeLoja: string;
  subtitulo?: string;
  corPrimaria?: string;
  corDestaque?: string;
  logoUrl?: string;
  heroMascoteUrl?: string;
  bannerUrl?: string;
  whatsappVipUrl?: string;
  instagramUrl?: string;
  plano: SubscriptionPlan;
  statusAssinatura?: SubscriptionStatus;
  shopeeAppId?: string;
  shopeeSecret?: string;
  mlAffiliateTag?: string;
  mlMattTool?: string;
  shopeeAffiliateId?: string;
  ownerEmail?: string;
  ownerPassword?: string;
  dominioCustomizado?: string;
  whatsappContato?: string;
  cpfCnpj?: string;
  asaasCustomerId?: string;
  asaasSubscriptionId?: string;
  asaasPaymentUrl?: string;
}): Promise<LojaAfiliado> {
  const cleanSlug =
    input.slug
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || `loja-${Date.now()}`;

  const newStore: LojaAfiliado = {
    id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `store-${Date.now()}`,
    slug: cleanSlug,
    nomeLoja: input.nomeLoja.trim(),
    subtitulo: input.subtitulo?.trim() || `Achadinhos selecionados e ofertas imperdíveis por ${input.nomeLoja.trim()}`,
    corPrimaria: input.corPrimaria || '#0F172A',
    corDestaque: input.corDestaque || '#FFE600',
    logoUrl: input.logoUrl?.trim() || (cleanSlug === 'clarice' ? '/icons/icon-192x192.png' : undefined),
    heroMascoteUrl: input.heroMascoteUrl?.trim() || (cleanSlug === 'clarice' ? '/brand/clarice-hero.png' : undefined),
    bannerUrl: input.heroMascoteUrl?.trim() || (cleanSlug === 'clarice' ? '/brand/clarice-hero.png' : undefined),
    whatsappVipUrl: input.whatsappVipUrl?.trim() || '',
    instagramUrl: input.instagramUrl?.trim() || '',
    plano: input.plano,
    statusAssinatura: input.statusAssinatura || 'ativo',
    shopeeAppId: input.shopeeAppId?.trim() || '',
    shopeeSecret: input.shopeeSecret?.trim() || '',
    mlAffiliateTag: input.mlAffiliateTag?.trim() || '',
    mlMattTool: input.mlMattTool?.trim() || '',
    shopeeAffiliateId: input.shopeeAffiliateId?.trim() || input.shopeeAppId?.trim() || '',
    ownerEmail: input.ownerEmail?.trim().toLowerCase() || '',
    ownerPassword: input.ownerPassword?.trim() || '',
    dominioCustomizado: input.dominioCustomizado?.trim().toLowerCase() || '',
    whatsappContato: input.whatsappContato?.trim() || '',
    cpfCnpj: input.cpfCnpj?.trim() || '',
    asaasCustomerId: input.asaasCustomerId?.trim() || undefined,
    asaasSubscriptionId: input.asaasSubscriptionId?.trim() || undefined,
    asaasPaymentUrl: input.asaasPaymentUrl?.trim() || undefined,
    createdAt: new Date().toISOString(),
  };

  // Tenta persistir no Supabase se configurado (nunca mascara erro de gravação)
  if (isSupabaseConfigured) {
    const srvRes = await createStoreServerFn({
      data: {
        ...input,
        id: newStore.id,
        slug: newStore.slug,
        nomeLoja: newStore.nomeLoja,
        subtitulo: newStore.subtitulo,
        corPrimaria: newStore.corPrimaria,
        corDestaque: newStore.corDestaque,
        logoUrl: newStore.logoUrl || null,
        heroMascoteUrl: newStore.heroMascoteUrl || null,
        whatsappVipUrl: newStore.whatsappVipUrl,
        instagramUrl: newStore.instagramUrl,
        plano: newStore.plano,
        statusAssinatura: newStore.statusAssinatura,
        ownerEmail: newStore.ownerEmail,
        ownerPassword: newStore.ownerPassword,
        dominioCustomizado: newStore.dominioCustomizado,
        whatsappContato: newStore.whatsappContato,
        cpfCnpj: newStore.cpfCnpj,
      },
    });

    if (!srvRes?.success || !srvRes.data) {
      throw new Error(srvRes?.error || 'Falha ao salvar sua loja no banco de dados.');
    }

    const createdStore = mapRowToStore(srvRes.data);
    const updatedStores = getLocalStores();
    const idx = updatedStores.findIndex((s) => s.slug === createdStore.slug);
    if (idx >= 0) updatedStores[idx] = createdStore;
    else updatedStores.unshift(createdStore);
    saveLocalStores(updatedStores);
    return createdStore;
  }

  // Salva localmente apenas quando Supabase não está configurado (ambiente offline/teste)
  const localStores = getLocalStores();
  const existingIdx = localStores.findIndex((s) => s.slug === newStore.slug);
  if (existingIdx >= 0) {
    localStores[existingIdx] = newStore;
  } else {
    localStores.unshift(newStore);
  }
  saveLocalStores(localStores);

  return newStore;
}

export async function updateStoreBranding(
  slug: string,
  updates: Partial<LojaAfiliado>
): Promise<LojaAfiliado | null> {
  const local = getLocalStores();
  const targetIdx = local.findIndex((s) => s.slug === slug);
  if (targetIdx >= 0) {
    local[targetIdx] = { ...local[targetIdx]!, ...updates };
    saveLocalStores(local);
  }

  // 1. Tenta atualizar via Server Function segura (Service Role) para blindar contra bloqueios de RLS no painel do lojista
  try {
    const srvRes = await lojistaUpdateStoreBrandingServerFn({
      data: { slug, updates, authToken: getAdminAuthToken() },
    });
    if (srvRes?.success && srvRes.data) {
      return mapRowToStore(srvRes.data);
    }
  } catch (srvErr) {
    console.warn('[updateStoreBranding] Server function indisponível ou em ambiente estático, tentando cliente direto:', srvErr);
  }

  if (isSupabaseConfigured) {
    try {
      const dbPayload: any = {};
      if (updates.nomeLoja !== undefined) dbPayload.nome_loja = updates.nomeLoja;
      if (updates.subtitulo !== undefined) dbPayload.subtitulo = updates.subtitulo;
      if (updates.corPrimaria !== undefined) dbPayload.cor_primaria = updates.corPrimaria;
      if (updates.corDestaque !== undefined) dbPayload.cor_destaque = updates.corDestaque;
      if (updates.logoUrl !== undefined) dbPayload.logo_url = updates.logoUrl;
      if (updates.heroMascoteUrl !== undefined) dbPayload.hero_mascote_url = updates.heroMascoteUrl;
      if (updates.whatsappVipUrl !== undefined) dbPayload.whatsapp_vip_url = updates.whatsappVipUrl;
      if (updates.instagramUrl !== undefined) dbPayload.instagram_url = updates.instagramUrl;
      if (updates.dominioCustomizado !== undefined) dbPayload.dominio_customizado = updates.dominioCustomizado || null;
      if (updates.shopeeAppId !== undefined) dbPayload.shopee_app_id = updates.shopeeAppId;
      if (updates.shopeeSecret !== undefined) dbPayload.shopee_secret = updates.shopeeSecret;
      const effectiveTag =
        updates.mlAffiliateTag !== undefined
          ? updates.mlAffiliateTag
          : local[targetIdx]?.mlAffiliateTag || '';
      const effectiveTool =
        updates.mlMattTool !== undefined
          ? updates.mlMattTool
          : local[targetIdx]?.mlMattTool || '';

      if (updates.shopeeSecret !== undefined && !updates.shopeeSecret.includes('|')) {
        dbPayload.shopee_secret = updates.shopeeSecret || null;
      } else if (effectiveTool) {
        dbPayload.shopee_secret = `${effectiveTag}|${effectiveTool}`;
      } else if (updates.mlAffiliateTag !== undefined) {
        dbPayload.shopee_secret = updates.mlAffiliateTag || null;
      }

      if (updates.shopeeAppId !== undefined && updates.shopeeAppId.trim()) {
        dbPayload.shopee_app_id = updates.shopeeAppId.trim();
      } else if (updates.shopeeAffiliateId !== undefined) {
        dbPayload.shopee_app_id = updates.shopeeAffiliateId || null;
      }

      const { data, error } = await supabase
        .from('lojas_afiliados')
        .update(dbPayload)
        .eq('slug', slug)
        .select()
        .single();

      if (!error && data) {
        return mapRowToStore(data);
      }

      // Se as colunas ml_affiliate_tag/ml_matt_tool/shopee_affiliate_id ainda não foram criadas no Supabase via migração SQL,
      // persiste nos campos de compatibilidade shopee_secret e shopee_app_id sem derrubar o salvamento
      if (error && error.message?.includes('schema cache')) {
        const { ml_affiliate_tag, ml_matt_tool, shopee_affiliate_id, ...fallbackPayload } = dbPayload;
        fallbackPayload.shopee_secret = effectiveTool ? `${effectiveTag}|${effectiveTool}` : (effectiveTag || null);
        if (updates.shopeeAffiliateId !== undefined) fallbackPayload.shopee_app_id = updates.shopeeAffiliateId || null;

        const { data: fbData, error: fbError } = await supabase
          .from('lojas_afiliados')
          .update(fallbackPayload)
          .eq('slug', slug)
          .select()
          .single();

        if (!fbError && fbData) {
          const store = mapRowToStore(fbData);
          store.mlAffiliateTag = effectiveTag;
          store.mlMattTool = effectiveTool;
          store.shopeeAffiliateId = updates.shopeeAffiliateId || local[targetIdx]?.shopeeAffiliateId || '';
          return store;
        }
      }
    } catch (err) {
      console.warn('[tenantService] Falha ao atualizar branding no Supabase:', err);
    }
  }

  return targetIdx >= 0 ? local[targetIdx]! : null;
}

export async function updateStoreSubscriptionStatus(
  id: string,
  newStatus: SubscriptionStatus
): Promise<boolean> {
  const local = getLocalStores();
  const target = local.find((s) => s.id === id || s.slug === id);
  if (target) {
    target.statusAssinatura = newStatus;
    saveLocalStores(local);
  }

  if (isSupabaseConfigured) {
    try {
      const { error } = await supabase
        .from('lojas_afiliados')
        .update({ status_assinatura: newStatus })
        .or(`id.eq.${id},slug.eq.${id}`);

      if (error) {
        console.warn('[tenantService] Falha ao atualizar status no Supabase:', error.message);
        return false;
      }
      return true;
    } catch (err) {
      console.warn('[tenantService] Conexão falhou ao atualizar status:', err);
      return false;
    }
  }

  return true;
}

export async function createAsaasCheckout(payload: {
  loja_slug: string;
  nome: string;
  email: string;
  cpfCnpj?: string;
  whatsapp?: string;
  plano: SubscriptionPlan;
}): Promise<{
  success: boolean;
  simulated?: boolean;
  paymentUrl?: string;
  invoiceUrl?: string;
  subscriptionId?: string;
  customerId?: string;
  paymentId?: string | null;
  pixQrCodeImage?: string | null;
  pixCopyPaste?: string | null;
  pixExpiresAt?: string | null;
  error?: string;
}> {
  try {
    const res = await fetch('/api/asaas/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return await res.json();
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function checkAsaasPaymentStatus(paymentId: string): Promise<{
  success: boolean;
  status?: string;
  paid: boolean;
  error?: string;
}> {
  try {
    const res = await fetch(`/api/asaas/payment-status?paymentId=${encodeURIComponent(paymentId)}`);
    return await res.json();
  } catch (err) {
    return {
      success: false,
      paid: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function checkSlugAvailable(slug: string): Promise<boolean> {
  const clean = slug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-');
  if (!clean || clean.length < 3) return false;

  const reserved = ['admin', 'api', 'clarice', 'login', 'criar-loja', 'suporte', 'checkout', 'webhook'];
  if (reserved.includes(clean)) return false;

  const localStores = getLocalStores();
  if (localStores.some((s) => s.slug === clean)) return false;

  if (!isSupabaseConfigured) return true;

  for (const table of ['v_lojas_publicas', 'lojas_afiliados'] as const) {
    const { data, error } = await supabase
      .from(table)
      .select('slug')
      .eq('slug', clean)
      .maybeSingle();

    if (!error) {
      return !data;
    }
    if (table === 'lojas_afiliados') {
      throw new Error(`Erro ao verificar disponibilidade do endereço: ${error.message}`);
    }
  }

  return true;
}

export async function approveStore(idOrSlug: string): Promise<boolean> {
  const nextDueDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const local = getLocalStores();
  const target = local.find((s) => s.id === idOrSlug || s.slug === idOrSlug);
  if (target) {
    target.statusAssinatura = 'ativo';
    target.vencimentoEm = nextDueDate;
    saveLocalStores(local);
  }

  if (isSupabaseConfigured) {
    try {
      const { error } = await supabase
        .from('lojas_afiliados')
        .update({
          status_assinatura: 'ativo',
          vencimento_em: nextDueDate,
        })
        .or(`id.eq.${idOrSlug},slug.eq.${idOrSlug}`);

      if (error) {
        console.warn('[tenantService] Falha ao aprovar loja no Supabase:', error.message);
        return false;
      }
      return true;
    } catch (err) {
      console.warn('[tenantService] Erro ao aprovar loja:', err);
      return false;
    }
  }

  return true;
}

export async function rejectStore(idOrSlug: string): Promise<boolean> {
  return await updateStoreSubscriptionStatus(idOrSlug, 'suspenso');
}

export async function updateStorePassword(idOrSlug: string, newPassword: string): Promise<boolean> {
  if (!newPassword) return false;
  const cleanPassword = newPassword.trim();
  const local = getLocalStores();
  const target = local.find((s) => s.id === idOrSlug || s.slug === idOrSlug);
  if (target) {
    target.ownerPassword = cleanPassword;
    saveLocalStores(local);
  }

  if (isSupabaseConfigured) {
    try {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idOrSlug);
      const query = supabase.from('lojas_afiliados').update({ owner_password: cleanPassword });
      const { error } = isUuid ? await query.eq('id', idOrSlug) : await query.eq('slug', idOrSlug);
      if (error) {
        console.warn('[tenantService] Aviso ao atualizar senha no Supabase:', error.message);
        return false;
      }
      return true;
    } catch (err) {
      console.warn('[tenantService] Erro ao atualizar senha:', err);
      return false;
    }
  }

  return true;
}

