import { createServerFn } from '@tanstack/react-start';
import { createClient } from '@supabase/supabase-js';
import type { SubscriptionPlan, SubscriptionStatus } from '@/types/tenant';
import { getPlanPermissions } from '@/config/planPermissions';
import {
  generateNextKnownErrorCode,
  type KnownErrorRecord,
  type UpsertKnownErrorInput,
} from '@/utils/kedbHelpers';
import {
  requireLojistaOrAdminAuth,
  requireSuperAdminAuth,
  signServerSessionToken,
} from './serverAuth';

export function getSupabaseAdmin() {
  const supabaseUrl =
    process.env.VITE_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    'https://tuxvpzeciwxgxhmcrprt.supabase.co';
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

  if (!supabaseKey) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY não configurada no servidor.');
  }

  return createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export interface AuditLogEntry {
  id: string;
  created_at: string;
  loja_slug: string;
  actor_role: string;
  actor_email: string | null;
  action: string;
  entity_id: string | null;
  entity_title: string | null;
  payload: Record<string, any>;
}

export interface AdminUpdateTenantDataInput {
  slug: string;
  updates: {
    nome_loja?: string;
    owner_email?: string;
    whatsapp_contato?: string;
    cpf_cnpj?: string;
    plano?: SubscriptionPlan;
    status_assinatura?: SubscriptionStatus;
    ml_affiliate_tag?: string;
    ml_matt_tool?: string;
    shopee_affiliate_id?: string;
    shopee_app_id?: string;
    shopee_secret?: string;
    whatsapp_vip_url?: string;
    instagram_url?: string;
    subtitulo?: string;
    cor_primaria?: string;
    cor_destaque?: string;
    dominio_customizado?: string;
  };
  actorEmail?: string;
  authToken?: string;
}

/**
 * 0A. Autenticação Super Admin via PIN no servidor (emite token assinado)
 */
export const verifySuperAdminPinServerFn = createServerFn({ method: 'POST' })
  .validator((d: { pin: string }) => d)
  .handler(async (ctx) => {
    const expectedPin = (
      process.env.ADMIN_PIN ||
      process.env.VITE_ADMIN_PIN ||
      ''
    ).trim();
    const receivedPin = (ctx.data?.pin || '').trim();

    if (!expectedPin || receivedPin !== expectedPin) {
      return { success: false, error: 'PIN incorreto. Tente novamente.' };
    }

    const token = await signServerSessionToken({
      role: 'super_admin',
      email: 'superadmin@clarice.com.br',
    });

    return { success: true, token };
  });

/**
 * 0B. Autenticação de Lojista via E-mail + Senha no servidor (compatível com RLS restrito)
 */
export const lojistaLoginServerFn = createServerFn({ method: 'POST' })
  .validator((d: { email: string; password?: string }) => d)
  .handler(async (ctx) => {
    const cleanEmail = (ctx.data?.email || '').trim().toLowerCase();
    const password = (ctx.data?.password || '').trim();

    if (!cleanEmail || !cleanEmail.includes('@')) {
      return { success: false, error: 'Informe um e-mail válido.' };
    }

    const supabaseAdmin = getSupabaseAdmin();
    const { data: storeRow, error } = await supabaseAdmin
      .from('lojas_afiliados')
      .select('*')
      .ilike('owner_email', cleanEmail)
      .maybeSingle();

    if (error || !storeRow) {
      return {
        success: false,
        error: 'Nenhuma loja encontrada para este e-mail. Fale com o suporte ou crie sua conta.',
      };
    }

    if (storeRow.status_assinatura === 'pendente') {
      return {
        success: false,
        error:
          'Acesso bloqueado: Seu cadastro ou pagamento está pendente de confirmação. Efetue o pagamento da sua assinatura para liberar o painel.',
      };
    }
    if (storeRow.status_assinatura === 'suspenso') {
      return {
        success: false,
        error: 'Acesso suspenso: Sua conta está desativada. Fale com a equipe de suporte.',
      };
    }

    const savedPassword = (storeRow.owner_password || '').trim();
    if (savedPassword !== '') {
      if (!password) {
        return { success: false, error: 'Informe sua senha de acesso.' };
      }
      if (password !== savedPassword) {
        return { success: false, error: 'Senha incorreta para esta loja. Tente novamente.' };
      }
    } else if (password) {
      await supabaseAdmin
        .from('lojas_afiliados')
        .update({ owner_password: password })
        .eq('slug', storeRow.slug);
    }

    const token = await signServerSessionToken({
      role: 'lojista',
      slug: storeRow.slug,
      email: cleanEmail,
    });

    const sanitizedStore = { ...storeRow, owner_password: undefined };
    return { success: true, store: sanitizedStore, token };
  });

/**
 * 0C. Lista todas as lojas SaaS (Super Admin autenticado)
 */
export const adminListAllStoresServerFn = createServerFn({ method: 'POST' })
  .validator((d: { authToken?: string } = {}) => d)
  .handler(async (ctx) => {
    await requireSuperAdminAuth(ctx.data?.authToken);
    const supabaseAdmin = getSupabaseAdmin();
    const { data, error } = await supabaseAdmin
      .from('lojas_afiliados')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      return { success: false, error: error.message, stores: [] };
    }
    return { success: true, stores: data || [] };
  });

/**
 * 0D. Criação segura de loja no /criar-loja via Service Role (nunca mascara erro do banco)
 */
export const createStoreServerFn = createServerFn({ method: 'POST' })
  .validator((d: Record<string, any>) => d)
  .handler(async (ctx) => {
    const supabaseAdmin = getSupabaseAdmin();
    const input = ctx.data || {};

    const cleanSlug = (input.slug || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');

    if (!cleanSlug || cleanSlug.length < 3) {
      return { success: false, error: 'Endereço da loja inválido (mínimo 3 caracteres).' };
    }

    const { data: existing } = await supabaseAdmin
      .from('lojas_afiliados')
      .select('slug')
      .eq('slug', cleanSlug)
      .maybeSingle();

    if (existing) {
      return { success: false, error: 'Este endereço de loja já está em uso.' };
    }

    const insertPayload: Record<string, any> = {
      id: input.id,
      slug: cleanSlug,
      nome_loja: (input.nomeLoja || '').trim(),
      subtitulo: (input.subtitulo || '').trim(),
      cor_primaria: input.corPrimaria || '#0F172A',
      cor_destaque: input.corDestaque || '#FFE600',
      logo_url: input.logoUrl || null,
      hero_mascote_url: input.heroMascoteUrl || null,
      whatsapp_vip_url: input.whatsappVipUrl || '',
      instagram_url: input.instagramUrl || '',
      plano: input.plano || 'start',
      status_assinatura: input.statusAssinatura || 'pendente',
      shopee_app_id: input.shopeeAffiliateId || input.shopeeAppId || null,
      shopee_secret: input.mlMattTool
        ? `${input.mlAffiliateTag || ''}|${input.mlMattTool}`
        : input.shopeeSecret || input.mlAffiliateTag || null,
      owner_email: (input.ownerEmail || '').trim().toLowerCase(),
      owner_password: (input.ownerPassword || '').trim() || null,
      dominio_customizado:
        input.plano === 'advanced'
          ? (input.dominioCustomizado || '').trim().toLowerCase() || null
          : null,
      whatsapp_contato: (input.whatsappContato || '').trim() || null,
      cpf_cnpj: (input.cpfCnpj || '').trim() || null,
      ...(input.asaasCustomerId ? { asaas_customer_id: String(input.asaasCustomerId).trim() } : {}),
      ...(input.asaasSubscriptionId ? { asaas_subscription_id: String(input.asaasSubscriptionId).trim() } : {}),
      ...(input.asaasPaymentUrl ? { asaas_payment_url: String(input.asaasPaymentUrl).trim() } : {}),
    };

    const { data, error } = await supabaseAdmin
      .from('lojas_afiliados')
      .insert(insertPayload)
      .select()
      .single();

    if (error || !data) {
      return {
        success: false,
        error: error?.message || 'Não foi possível salvar sua loja no banco de dados.',
      };
    }

    return { success: true, data: { ...data, owner_password: undefined } };
  });

/**
 * 1. Atualiza qualquer dado cadastral / afiliado da loja com auditoria
 */
export const adminUpdateTenantDataServerFn = createServerFn({ method: 'POST' })
  .validator((d: AdminUpdateTenantDataInput) => d)
  .handler(async (ctx) => {
    await requireSuperAdminAuth(ctx.data.authToken);
    const { slug, updates, actorEmail } = ctx.data;
    const supabaseAdmin = getSupabaseAdmin();

    try {
      // 1. Busca dados atuais para histórico
      const { data: currentStore, error: fetchErr } = await supabaseAdmin
        .from('lojas_afiliados')
        .select('*')
        .eq('slug', slug)
        .maybeSingle();

      if (fetchErr || !currentStore) {
        return { success: false, error: 'Loja não encontrada no banco de dados.' };
      }

      // 2. Prepara o payload para o banco
      const dbPayload: any = {};
      if (updates.nome_loja !== undefined) dbPayload.nome_loja = updates.nome_loja.trim();
      if (updates.subtitulo !== undefined) dbPayload.subtitulo = updates.subtitulo.trim();
      if (updates.owner_email !== undefined) dbPayload.owner_email = updates.owner_email.trim().toLowerCase();
      if (updates.whatsapp_contato !== undefined) dbPayload.whatsapp_contato = updates.whatsapp_contato.trim();
      if (updates.cpf_cnpj !== undefined) dbPayload.cpf_cnpj = updates.cpf_cnpj.trim();
      if (updates.plano !== undefined) dbPayload.plano = updates.plano;
      if (updates.status_assinatura !== undefined) dbPayload.status_assinatura = updates.status_assinatura;
      if (updates.whatsapp_vip_url !== undefined) dbPayload.whatsapp_vip_url = updates.whatsapp_vip_url.trim();
      if (updates.instagram_url !== undefined) dbPayload.instagram_url = updates.instagram_url.trim();
      if (updates.cor_primaria !== undefined) dbPayload.cor_primaria = updates.cor_primaria;
      if (updates.cor_destaque !== undefined) dbPayload.cor_destaque = updates.cor_destaque;

      const effectivePlan = (updates.plano ?? currentStore.plano ?? 'start') as SubscriptionPlan;
      if (updates.dominio_customizado !== undefined) {
        const cleanDomain = updates.dominio_customizado.trim().toLowerCase() || null;
        if (cleanDomain && effectivePlan !== 'advanced') {
          return {
            success: false,
            error: 'Domínio customizado é exclusivo do plano Advanced (R$ 197/mês).',
          };
        }
        dbPayload.dominio_customizado = cleanDomain;
      }

      // Tratamento de tags de afiliado
      const effectiveMlTag =
        updates.ml_affiliate_tag !== undefined
          ? updates.ml_affiliate_tag.trim()
          : (currentStore.ml_affiliate_tag || currentStore.shopee_secret?.split('|')[0] || '');
      const effectiveMlTool =
        updates.ml_matt_tool !== undefined
          ? updates.ml_matt_tool.trim()
          : (currentStore.ml_matt_tool || currentStore.shopee_secret?.split('|')[1] || '');
      const effectiveShopeeId =
        updates.shopee_affiliate_id !== undefined
          ? updates.shopee_affiliate_id.trim()
          : (currentStore.shopee_affiliate_id || currentStore.shopee_app_id || '');

      // Campos compatíveis universais
      dbPayload.shopee_secret = effectiveMlTool
        ? `${effectiveMlTag}|${effectiveMlTool}`
        : effectiveMlTag || null;
      dbPayload.shopee_app_id = effectiveShopeeId || null;

      // Credenciais Shopee Open API (se fornecidas explicitamente)
      if (updates.shopee_app_id !== undefined) {
        dbPayload.shopee_app_id = updates.shopee_app_id.trim() || effectiveShopeeId || null;
      }
      if (updates.shopee_secret !== undefined && !updates.shopee_secret.includes('|')) {
        dbPayload.shopee_secret = updates.shopee_secret.trim() || null;
      }

      // Tenta atualizar colunas diretas caso existam na tabela
      if (updates.ml_affiliate_tag !== undefined) dbPayload.ml_affiliate_tag = effectiveMlTag || null;
      if (updates.ml_matt_tool !== undefined) dbPayload.ml_matt_tool = effectiveMlTool || null;
      if (updates.shopee_affiliate_id !== undefined) dbPayload.shopee_affiliate_id = effectiveShopeeId || null;

      let { data: updated, error: updateErr } = await supabaseAdmin
        .from('lojas_afiliados')
        .update(dbPayload)
        .eq('slug', slug)
        .select()
        .single();

      // Fallback se colunas diretas não existirem no schema cache
      if (updateErr && updateErr.message?.includes('schema cache')) {
        delete dbPayload.ml_affiliate_tag;
        delete dbPayload.ml_matt_tool;
        delete dbPayload.shopee_affiliate_id;

        const fb = await supabaseAdmin
          .from('lojas_afiliados')
          .update(dbPayload)
          .eq('slug', slug)
          .select()
          .single();

        updated = fb.data;
        updateErr = fb.error;
      }

      if (updateErr) {
        return { success: false, error: `Erro ao atualizar loja: ${updateErr.message}` };
      }

      // 3. Registra auditoria
      await supabaseAdmin.from('saas_audit_logs').insert({
        loja_slug: slug,
        actor_role: 'super_admin',
        actor_email: actorEmail || 'super_admin@clarice.com',
        action: 'LOJA_ATUALIZADA',
        entity_id: slug,
        entity_title: updates.nome_loja || currentStore.nome_loja,
        payload: {
          updates,
          previous: {
            nome_loja: currentStore.nome_loja,
            plano: currentStore.plano,
            status_assinatura: currentStore.status_assinatura,
            owner_email: currentStore.owner_email,
            shopee_secret: currentStore.shopee_secret,
            shopee_app_id: currentStore.shopee_app_id,
          },
        },
      });

      return { success: true, store: updated };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Erro inesperado ao atualizar loja.' };
    }
  });

/**
 * 2. Redefine a senha do lojista no Supabase Auth e lojas_afiliados com auditoria
 */
export const adminResetTenantPasswordServerFn = createServerFn({ method: 'POST' })
  .validator((d: { slug: string; ownerEmail: string; newPassword: string; actorEmail?: string; authToken?: string }) => d)
  .handler(async (ctx) => {
    await requireSuperAdminAuth(ctx.data.authToken);
    const { slug, ownerEmail, newPassword, actorEmail } = ctx.data;
    const supabaseAdmin = getSupabaseAdmin();
    const cleanEmail = ownerEmail.trim().toLowerCase();

    if (!newPassword || newPassword.length < 6) {
      return { success: false, error: 'A senha deve conter no mínimo 6 caracteres.' };
    }

    try {
      // 1. Procura usuário existente no Supabase Auth
      const { data: usersData, error: listErr } = await supabaseAdmin.auth.admin.listUsers();
      if (listErr) {
        console.warn('[superAdminServerFn] Falha ao listar usuários no Auth:', listErr.message);
      }

      const existingUser = usersData?.users?.find(
        (u) => u.email?.trim().toLowerCase() === cleanEmail
      );

      if (existingUser) {
        const { error: updUserErr } = await supabaseAdmin.auth.admin.updateUserById(
          existingUser.id,
          { password: newPassword, email_confirm: true }
        );
        if (updUserErr) {
          return { success: false, error: `Erro no Supabase Auth: ${updUserErr.message}` };
        }
      } else {
        const { error: createErr } = await supabaseAdmin.auth.admin.createUser({
          email: cleanEmail,
          password: newPassword,
          email_confirm: true,
        });
        if (createErr) {
          return { success: false, error: `Erro ao criar usuário no Auth: ${createErr.message}` };
        }
      }

      // 2. Sincroniza owner_password na tabela lojas_afiliados se a coluna existir
      try {
        await supabaseAdmin
          .from('lojas_afiliados')
          .update({ owner_password: newPassword, owner_email: cleanEmail })
          .eq('slug', slug);
      } catch {
        // Coluna opcional
      }

      // 3. Registra auditoria
      await supabaseAdmin.from('saas_audit_logs').insert({
        loja_slug: slug,
        actor_role: 'super_admin',
        actor_email: actorEmail || 'super_admin@clarice.com',
        action: 'SENHA_REDEFINIDA',
        entity_id: slug,
        entity_title: cleanEmail,
        payload: {
          ownerEmail: cleanEmail,
          resetAt: new Date().toISOString(),
        },
      });

      return { success: true, message: 'Senha redefinida com sucesso!' };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Falha ao redefinir senha do lojista.' };
    }
  });

/**
 * 3. Exclui a loja permanentemente (produtos + lojas_afiliados + Auth) com auditoria
 */
export const adminDeleteTenantServerFn = createServerFn({ method: 'POST' })
  .validator((d: { slug: string; confirmationSlug: string; actorEmail?: string; authToken?: string }) => d)
  .handler(async (ctx) => {
    await requireSuperAdminAuth(ctx.data.authToken);
    const { slug, confirmationSlug, actorEmail } = ctx.data;
    const cleanSlug = slug.trim().toLowerCase();

    if (cleanSlug === 'clarice') {
      return { success: false, error: 'A loja matriz Clarice não pode ser excluída.' };
    }

    if (cleanSlug !== confirmationSlug.trim().toLowerCase()) {
      return { success: false, error: 'O slug digitado não corresponde à loja a ser excluída.' };
    }

    const supabaseAdmin = getSupabaseAdmin();

    try {
      // 1. Pega dados para auditoria
      const { data: store } = await supabaseAdmin
        .from('lojas_afiliados')
        .select('*')
        .eq('slug', cleanSlug)
        .maybeSingle();

      // 2. Exclui todos os produtos da loja
      const { error: prodDelErr } = await supabaseAdmin
        .from('produtos_clarice')
        .delete()
        .eq('loja_slug', cleanSlug);

      if (prodDelErr) {
        console.warn('[superAdminServerFn] Falha ao deletar produtos:', prodDelErr.message);
      }

      // 3. Exclui a loja de lojas_afiliados
      const { error: storeDelErr } = await supabaseAdmin
        .from('lojas_afiliados')
        .delete()
        .eq('slug', cleanSlug);

      if (storeDelErr) {
        return { success: false, error: `Erro ao excluir loja: ${storeDelErr.message}` };
      }

      // 4. Remove usuário no Supabase Auth se existir
      if (store?.owner_email) {
        try {
          const { data: usersData } = await supabaseAdmin.auth.admin.listUsers();
          const user = usersData?.users?.find(
            (u) => u.email?.trim().toLowerCase() === store.owner_email.trim().toLowerCase()
          );
          if (user) {
            await supabaseAdmin.auth.admin.deleteUser(user.id);
          }
        } catch (e) {
          console.warn('[superAdminServerFn] Falha ao remover usuário do Auth:', e);
        }
      }

      // 5. Registra auditoria
      await supabaseAdmin.from('saas_audit_logs').insert({
        loja_slug: cleanSlug,
        actor_role: 'super_admin',
        actor_email: actorEmail || 'super_admin@clarice.com',
        action: 'LOJA_EXCLUIDA',
        entity_id: cleanSlug,
        entity_title: store?.nome_loja || cleanSlug,
        payload: {
          deletedStore: store,
          deletedAt: new Date().toISOString(),
        },
      });

      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Falha ao excluir loja.' };
    }
  });

/**
 * 4. Retorna panorama completo da loja (dados, produtos e últimos 100 logs de auditoria)
 */
export const adminGetTenantOverviewServerFn = createServerFn({ method: 'POST' })
  .validator((d: { slug: string; authToken?: string }) => d)
  .handler(async (ctx) => {
    await requireSuperAdminAuth(ctx.data.authToken);
    const { slug } = ctx.data;
    const cleanSlug = slug.trim().toLowerCase();
    const supabaseAdmin = getSupabaseAdmin();

    try {
      const [storeRes, productsRes, logsRes] = await Promise.all([
        supabaseAdmin
          .from('lojas_afiliados')
          .select('*')
          .eq('slug', cleanSlug)
          .maybeSingle(),
        supabaseAdmin
          .from('produtos_clarice')
          .select('*')
          .eq('loja_slug', cleanSlug)
          .order('featured', { ascending: false })
          .order('created_at', { ascending: false }),
        supabaseAdmin
          .from('saas_audit_logs')
          .select('*')
          .eq('loja_slug', cleanSlug)
          .order('created_at', { ascending: false })
          .limit(100),
      ]);

      return {
        success: true,
        store: storeRes.data || null,
        products: productsRes.data || [],
        auditLogs: (logsRes.data as AuditLogEntry[]) || [],
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Falha ao buscar dados da loja.',
        store: null,
        products: [],
        auditLogs: [],
      };
    }
  });

/**
 * 5. Restaura produto excluído a partir do snapshot salvo em saas_audit_logs
 */
export const adminRestoreProductServerFn = createServerFn({ method: 'POST' })
  .validator((d: { logId: string; actorEmail?: string; authToken?: string }) => d)
  .handler(async (ctx) => {
    await requireSuperAdminAuth(ctx.data.authToken);
    const { logId, actorEmail } = ctx.data;
    const supabaseAdmin = getSupabaseAdmin();

    try {
      const { data: log, error: logErr } = await supabaseAdmin
        .from('saas_audit_logs')
        .select('*')
        .eq('id', logId)
        .single();

      if (logErr || !log || log.action !== 'PRODUTO_EXCLUIDO') {
        return { success: false, error: 'Registro de exclusão não encontrado.' };
      }

      const raw = log.payload?.product || log.payload;
      if (!raw || (!raw.title && !raw.titulo)) {
        return { success: false, error: 'Snapshot do produto indisponível no log.' };
      }

      const newId = crypto.randomUUID();
      const title = raw.title || raw.titulo;
      const currentPrice = Number(raw.currentPrice ?? raw.current_price ?? raw.preco_atual ?? 0);
      const originalPrice = Number(raw.originalPrice ?? raw.original_price ?? raw.preco_original ?? currentPrice);
      const discountPercent = Number(raw.discountPercent ?? raw.discount_percent ?? raw.desconto_percentual ?? 0);
      const installmentsText = raw.installmentsText ?? raw.installments_text ?? 'À vista';
      const affiliateUrl = raw.affiliateUrl ?? raw.affiliate_url ?? raw.link_afiliado;
      const imageUrl = raw.imageUrl ?? raw.image_url ?? raw.imagem_url;
      const category = raw.category || raw.categoria || 'Casa & Cozinha';
      const marketplace = raw.marketplace || 'mercadolivre';
      const lojaSlug = log.loja_slug;

      const restorePayload = {
        id: newId,
        mlb_id: raw.mlbId || raw.mlb_id || `MLB-${Date.now()}`,
        title,
        current_price: currentPrice,
        original_price: originalPrice,
        discount_percent: discountPercent,
        installments_text: installmentsText,
        affiliate_url: affiliateUrl,
        image_url: imageUrl,
        category,
        badge_text: raw.badgeText || raw.badge_text || 'Oferta Restaurada',
        free_shipping: Boolean(raw.freeShipping ?? raw.free_shipping),
        is_full: Boolean(raw.isFull ?? raw.is_full),
        rating: Number(raw.rating || 4.8),
        reviews_count: Number(raw.reviewsCount || raw.reviews_count || 10),
        featured: Boolean(raw.featured),
        active: true,
        status: 'ativo',
        marketplace,
        loja_slug: lojaSlug,
        created_at: new Date().toISOString(),
      };

      const { data: inserted, error: insErr } = await supabaseAdmin
        .from('produtos_clarice')
        .insert(restorePayload)
        .select()
        .single();

      if (insErr) {
        return { success: false, error: `Erro ao reinserir produto: ${insErr.message}` };
      }

      // Registra restauração na auditoria
      await supabaseAdmin.from('saas_audit_logs').insert({
        loja_slug: lojaSlug,
        actor_role: 'super_admin',
        actor_email: actorEmail || 'super_admin@clarice.com',
        action: 'PRODUTO_RESTAURADO',
        entity_id: newId,
        entity_title: title,
        payload: {
          originalLogId: logId,
          restoredProduct: inserted,
          restoredAt: new Date().toISOString(),
        },
      });

      return { success: true, restoredProduct: inserted };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Falha ao restaurar produto.' };
    }
  });

/**
 * 6. Registra ação de auditoria de produtos (CRIADO, EDITADO, EXCLUÍDO) de forma segura
 */
export const recordProductAuditServerFn = createServerFn({ method: 'POST' })
  .validator(
    (d: {
      lojaSlug: string;
      actorRole: 'super_admin' | 'lojista';
      actorEmail?: string;
      action: 'PRODUTO_CRIADO' | 'PRODUTO_EDITADO' | 'PRODUTO_EXCLUIDO' | 'PRODUTO_RESTAURADO';
      entityId?: string;
      entityTitle?: string;
      payload?: Record<string, any>;
      authToken?: string;
    }) => d
  )
  .handler(async (ctx) => {
    await requireLojistaOrAdminAuth(ctx.data.authToken, ctx.data.lojaSlug);
    const { lojaSlug, actorRole, actorEmail, action, entityId, entityTitle, payload } = ctx.data;
    const supabaseAdmin = getSupabaseAdmin();

    try {
      const { data, error } = await supabaseAdmin.from('saas_audit_logs').insert({
        loja_slug: lojaSlug || 'clarice',
        actor_role: actorRole || 'lojista',
        actor_email: actorEmail || null,
        action,
        entity_id: entityId || null,
        entity_title: entityTitle || null,
        payload: payload || {},
        created_at: new Date().toISOString(),
      }).select().single();

      return { success: !error, error: error?.message, id: data?.id };
    } catch (err: any) {
      return { success: false, error: err?.message };
    }
  });

export interface AdminShopeeCredentialsInput {
  appId: string;
  secret: string;
  actorEmail?: string;
  authToken?: string;
}

/**
 * Salva credenciais globais da Shopee Affiliate Open API (GraphQL)
 */
export const adminSaveGlobalShopeeCredentialsServerFn = createServerFn({ method: 'POST' })
  .validator((d: AdminShopeeCredentialsInput) => d)
  .handler(async (ctx) => {
    await requireSuperAdminAuth(ctx.data.authToken);
    const { appId, secret, actorEmail } = ctx.data;
    const supabaseAdmin = getSupabaseAdmin();
    const cleanAppId = appId?.trim() || null;
    const cleanSecret = secret?.trim() || null;

    try {
      // 1. Atualiza na loja matriz 'clarice' em lojas_afiliados
      const { error: storeErr } = await supabaseAdmin
        .from('lojas_afiliados')
        .update({
          shopee_app_id: cleanAppId,
          shopee_secret: cleanSecret,
        })
        .eq('slug', 'clarice');

      if (storeErr) {
        console.warn('[superAdminServerFn] Erro ao atualizar lojas_afiliados (clarice):', storeErr);
      }

      // 2. Tenta registrar em system_settings se a tabela existir
      try {
        await supabaseAdmin.from('system_settings').upsert([
          { key: 'shopee_app_id', value: cleanAppId },
          { key: 'shopee_secret', value: cleanSecret },
        ]);
      } catch {
        // system_settings pode não existir
      }

      // 3. Auditoria em saas_audit_logs
      try {
        await supabaseAdmin.from('saas_audit_logs').insert({
          loja_slug: 'clarice',
          actor_role: 'super_admin',
          actor_email: actorEmail || 'superadmin@clarice.com.br',
          action: 'GLOBAL_SHOPEE_CREDENTIALS_UPDATED',
          entity_id: 'clarice',
          entity_title: 'Credenciais Shopee Open API',
          payload: {
            shopee_app_id_configured: Boolean(cleanAppId),
            shopee_secret_configured: Boolean(cleanSecret),
            updated_at: new Date().toISOString(),
          },
        });
      } catch {
        // auditoria opcional
      }

      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Erro ao salvar credenciais' };
    }
  });

/**
 * Lê credenciais globais da Shopee Affiliate Open API (GraphQL)
 */
export const adminGetGlobalShopeeCredentialsServerFn = createServerFn({ method: 'POST' })
  .validator((d: { actorEmail?: string; authToken?: string } = {}) => d)
  .handler(async (ctx) => {
    await requireSuperAdminAuth(ctx.data?.authToken);
    const supabaseAdmin = getSupabaseAdmin();
    let appId =
      process.env.SHOPEE_APP_ID ||
      process.env.SHOPEE_AFFILIATE_APP_ID ||
      process.env.VITE_SHOPEE_APP_ID ||
      process.env.VITE_SHOPEE_AFFILIATE_APP_ID ||
      '';
    let secret =
      process.env.SHOPEE_SECRET ||
      process.env.SHOPEE_AFFILIATE_SECRET ||
      process.env.VITE_SHOPEE_SECRET ||
      process.env.VITE_SHOPEE_AFFILIATE_SECRET ||
      '';

    try {
      const { data } = await supabaseAdmin
        .from('lojas_afiliados')
        .select('shopee_app_id, shopee_secret')
        .eq('slug', 'clarice')
        .maybeSingle();

      if (data) {
        if (data.shopee_app_id) appId = data.shopee_app_id;
        if (data.shopee_secret && !data.shopee_secret.includes('|')) {
          secret = data.shopee_secret;
        }
      }
    } catch (err) {
      console.warn('[superAdminServerFn] Falha ao ler credenciais Shopee:', err);
    }

    return {
      success: true,
      appId,
      secret,
      configured: Boolean(appId && secret && !secret.includes('|')),
    };
  });

export interface LojistaUpdateStoreBrandingInput {
  slug: string;
  updates: Record<string, any>;
  authToken?: string;
}

/**
 * Atualização segura de identidade visual e dados do lojista via Service Role
 * Impede bloqueios de RLS quando o lojista estiver autenticado via PIN / owner_password
 */
export const lojistaUpdateStoreBrandingServerFn = createServerFn({ method: 'POST' })
  .validator((d: LojistaUpdateStoreBrandingInput) => d)
  .handler(async (ctx) => {
    const { slug, updates, authToken } = ctx.data;
    const cleanSlug = (slug || '').trim().toLowerCase();
    if (!cleanSlug) {
      return { success: false, error: 'Slug da loja não informado.' };
    }

    await requireLojistaOrAdminAuth(authToken, cleanSlug);
    const supabaseAdmin = getSupabaseAdmin();

    // Valida regra de plano no backend para domínio customizado (exclusivo Advanced)
    if (updates.dominioCustomizado !== undefined) {
      const cleanDomain = (updates.dominioCustomizado || '').trim().toLowerCase();
      if (cleanDomain) {
        const { data: storeRow } = await supabaseAdmin
          .from('lojas_afiliados')
          .select('plano')
          .eq('slug', cleanSlug)
          .maybeSingle();
        if (storeRow && storeRow.plano !== 'advanced') {
          return {
            success: false,
            error: 'Domínio customizado é exclusivo do plano Advanced (R$ 197/mês).',
          };
        }
      }
    }

    const dbPayload: Record<string, any> = {};
    if (updates.nomeLoja !== undefined) dbPayload.nome_loja = updates.nomeLoja;
    if (updates.subtitulo !== undefined) dbPayload.subtitulo = updates.subtitulo;
    if (updates.corPrimaria !== undefined) dbPayload.cor_primaria = updates.corPrimaria;
    if (updates.corDestaque !== undefined) dbPayload.cor_destaque = updates.corDestaque;
    if (updates.logoUrl !== undefined) dbPayload.logo_url = updates.logoUrl;
    if (updates.heroMascoteUrl !== undefined) dbPayload.hero_mascote_url = updates.heroMascoteUrl;
    if (updates.whatsappVipUrl !== undefined) dbPayload.whatsapp_vip_url = updates.whatsappVipUrl;
    if (updates.instagramUrl !== undefined) dbPayload.instagram_url = updates.instagramUrl;
    if (updates.dominioCustomizado !== undefined) dbPayload.dominio_customizado = updates.dominioCustomizado || null;
    if (updates.whatsappContato !== undefined) dbPayload.whatsapp_contato = updates.whatsappContato;

    // Tratamento de tags de afiliado / credenciais compatíveis
    const effectiveTag = (updates.mlAffiliateTag || '').trim();
    const effectiveTool = (updates.mlMattTool || '').trim();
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

    try {
      const { data, error } = await supabaseAdmin
        .from('lojas_afiliados')
        .update(dbPayload)
        .eq('slug', cleanSlug)
        .select()
        .single();

      if (error) {
        console.warn('[lojistaUpdateStoreBrandingServerFn] Erro ao atualizar loja:', error.message);
        return { success: false, error: error.message };
      }

      return { success: true, data };
    } catch (err: any) {
      console.error('[lojistaUpdateStoreBrandingServerFn] Exceção:', err);
      return { success: false, error: err?.message || 'Falha ao atualizar branding da loja.' };
    }
  });

export interface ClickEventsSummary {
  totalVisitas: number;
  cliquesPorPlano: {
    start: number;
    pro: number;
    advanced: number;
  };
  cliquesCtaFinal: number;
  taxaCliqueCta: number;
  tableReady: boolean;
}

/**
 * Resumo dos últimos 7 dias de cliques e funil na rota /criar-loja.
 */
export const fetchClickEventsSummaryServerFn = createServerFn({ method: 'POST' })
  .validator((d: { authToken?: string } = {}) => d)
  .handler(async (ctx): Promise<{ success: boolean; data: ClickEventsSummary }> => {
    const empty: ClickEventsSummary = {
      totalVisitas: 0,
      cliquesPorPlano: { start: 0, pro: 0, advanced: 0 },
      cliquesCtaFinal: 0,
      taxaCliqueCta: 0,
      tableReady: true,
    };

    try {
      await requireSuperAdminAuth(ctx.data?.authToken);
      const supabaseAdmin = getSupabaseAdmin();
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

      const { data, error } = await supabaseAdmin
        .from('eventos_clique')
        .select('evento, plano')
        .eq('rota', '/criar-loja')
        .gte('created_at', sevenDaysAgo)
        .limit(5000);

      if (error) {
        console.warn('[fetchClickEventsSummaryServerFn] Erro ao consultar eventos_clique:', error.message);
        return { success: false, data: { ...empty, tableReady: false } };
      }

      const rows = data || [];
      let totalVisitas = 0;
      let cliquesCtaFinal = 0;
      const cliquesPorPlano = { start: 0, pro: 0, advanced: 0 };

      for (const row of rows) {
        if (row.evento === 'page_view_criar_loja') {
          totalVisitas += 1;
        } else if (row.evento === 'select_plano') {
          if (row.plano === 'start') cliquesPorPlano.start += 1;
          else if (row.plano === 'pro') cliquesPorPlano.pro += 1;
          else if (row.plano === 'advanced') cliquesPorPlano.advanced += 1;
        } else if (row.evento === 'click_criar_minha_loja') {
          cliquesCtaFinal += 1;
        }
      }

      const taxaCliqueCta =
        totalVisitas > 0 ? Math.round((cliquesCtaFinal / totalVisitas) * 1000) / 10 : 0;

      return {
        success: true,
        data: {
          totalVisitas,
          cliquesPorPlano,
          cliquesCtaFinal,
          taxaCliqueCta,
          tableReady: true,
        },
      };
    } catch (err: any) {
      console.warn('[fetchClickEventsSummaryServerFn] Exceção:', err?.message);
      return { success: false, data: { ...empty, tableReady: false } };
    }
  });

/**
 * Salva/atualiza produto individual de forma segura (valida autorização e limite do plano Start)
 */
export const lojistaSaveProductServerFn = createServerFn({ method: 'POST' })
  .validator(
    (d: {
      lojaSlug: string;
      editingProductId?: string | null;
      payload: Record<string, any>;
      authToken?: string;
    }) => d
  )
  .handler(async (ctx) => {
    const { lojaSlug, editingProductId, payload, authToken } = ctx.data;
    const cleanSlug = (lojaSlug || '').trim().toLowerCase();
    if (!cleanSlug) {
      return { success: false, error: 'Slug da loja não informado.' };
    }

    const session = await requireLojistaOrAdminAuth(authToken, cleanSlug);
    const supabaseAdmin = getSupabaseAdmin();

    // Validação estrita no servidor antes de gravar
    const rawTitle = String(payload?.title || '').trim();
    if (!rawTitle || /^mercado\s*liv[re]e$/i.test(rawTitle)) {
      return { success: false, error: 'Título do produto inválido ou genérico.' };
    }
    if (!(Number(payload?.current_price) > 0)) {
      return { success: false, error: 'Preço do produto deve ser maior que zero.' };
    }
    if (!String(payload?.image_url || '').trim()) {
      return { success: false, error: 'URL da imagem do produto é obrigatória.' };
    }
    if (!String(payload?.affiliate_url || '').trim()) {
      return { success: false, error: 'Link de afiliado do produto é obrigatório.' };
    }
    if (!String(payload?.mlb_id || '').trim()) {
      payload.mlb_id = `MLB-${Date.now()}`;
    }

    // Valida limite de 50 produtos para plano Start na criação
    if (!editingProductId && session.role !== 'super_admin') {
      const { data: storeRow } = await supabaseAdmin
        .from('lojas_afiliados')
        .select('plano')
        .eq('slug', cleanSlug)
        .maybeSingle();

      const plan = (storeRow?.plano as SubscriptionPlan) || 'start';
      const permissions = getPlanPermissions(plan);
      if (Number.isFinite(permissions.maxProducts)) {
        const { count } = await supabaseAdmin
          .from('produtos_clarice')
          .select('*', { count: 'exact', head: true })
          .eq('loja_slug', cleanSlug);

        if ((count ?? 0) >= permissions.maxProducts) {
          return {
            success: false,
            error: `Limite de ${permissions.maxProducts} produtos do plano ${plan.toUpperCase()} atingido. Faça upgrade para cadastrar produtos ilimitados.`,
          };
        }
      }
    }

    if (editingProductId) {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        editingProductId
      );
      let query = supabaseAdmin.from('produtos_clarice').update(payload);
      query = isUuid
        ? query.eq('id', editingProductId)
        : query.eq('mlb_id', editingProductId);
      const { data: updated, error } = await query.eq('loja_slug', cleanSlug).select('*').single();
      if (error || !updated) return { success: false, error: error?.message || 'Produto não encontrado para atualização.' };
      return { success: true, id: updated.id, product: updated };
    }

    const { data: inserted, error } = await supabaseAdmin
      .from('produtos_clarice')
      .insert({ ...payload, loja_slug: cleanSlug })
      .select('*')
      .single();

    if (error || !inserted?.id) {
      const errDetail = [error?.message, error?.details].filter(Boolean).join(' — ');
      return { success: false, error: errDetail || 'Falha ao inserir produto no banco.' };
    }
    return { success: true, id: inserted.id, product: inserted };
  });

/**
 * Importação em lote segura (valida autorização e limite do plano Start no backend)
 */
export const lojistaBatchInsertProductsServerFn = createServerFn({ method: 'POST' })
  .validator(
    (d: {
      lojaSlug: string;
      rows: Record<string, any>[];
      authToken?: string;
    }) => d
  )
  .handler(async (ctx) => {
    const { lojaSlug, rows, authToken } = ctx.data;
    const cleanSlug = (lojaSlug || '').trim().toLowerCase();
    if (!cleanSlug || !Array.isArray(rows) || rows.length === 0) {
      return { success: false, error: 'Dados inválidos para importação em lote.' };
    }

    const session = await requireLojistaOrAdminAuth(authToken, cleanSlug);
    const supabaseAdmin = getSupabaseAdmin();

    if (session.role !== 'super_admin') {
      const { data: storeRow } = await supabaseAdmin
        .from('lojas_afiliados')
        .select('plano')
        .eq('slug', cleanSlug)
        .maybeSingle();

      const plan = (storeRow?.plano as SubscriptionPlan) || 'start';
      const permissions = getPlanPermissions(plan);
      if (Number.isFinite(permissions.maxProducts)) {
        const { count } = await supabaseAdmin
          .from('produtos_clarice')
          .select('*', { count: 'exact', head: true })
          .eq('loja_slug', cleanSlug);

        const currentCount = count ?? 0;
        if (currentCount + rows.length > permissions.maxProducts) {
          return {
            success: false,
            error: `Limite de ${permissions.maxProducts} produtos do plano ${plan.toUpperCase()} atingido (${currentCount} ativos).`,
          };
        }
      }
    }

    const { error } = await supabaseAdmin.from('produtos_clarice').insert(rows);
    if (error) return { success: false, error: error.message };
    return { success: true };
  });

function sanitizePublicStoreRow(row: Record<string, any> | null) {
  if (!row) return null;
  const rawSecret = typeof row['shopee_secret'] === 'string' ? row['shopee_secret'] : '';
  let mlTag = row['ml_affiliate_tag'] || '';
  let mlTool = row['ml_matt_tool'] || '';
  if (!mlTool && rawSecret.includes('|')) {
    const [t, tool] = rawSecret.split('|');
    if (!mlTag && t) mlTag = t.trim();
    if (tool) mlTool = tool.trim();
  }
  return {
    id: row['id'],
    slug: row['slug'],
    nome_loja: row['nome_loja'],
    subtitulo: row['subtitulo'],
    cor_primaria: row['cor_primaria'],
    cor_destaque: row['cor_destaque'],
    logo_url: row['logo_url'],
    hero_mascote_url: row['hero_mascote_url'],
    banner_url: row['banner_url'],
    whatsapp_vip_url: row['whatsapp_vip_url'],
    instagram_url: row['instagram_url'],
    ml_affiliate_tag: mlTag || undefined,
    ml_matt_tool: mlTool || undefined,
    plano: row['plano'],
    status_assinatura: row['status_assinatura'],
    vencimento_em: row['vencimento_em'],
    dominio_customizado: row['dominio_customizado'],
    whatsapp_contato: row['whatsapp_contato'],
    created_at: row['created_at'],
  };
}

/**
 * Leitura pública segura de vitrine por slug ou domínio customizado (não expõe credenciais sensíveis)
 */
export const fetchPublicStoreServerFn = createServerFn({ method: 'POST' })
  .validator((d: { slug?: string; domain?: string }) => d)
  .handler(async (ctx) => {
    const supabaseAdmin = getSupabaseAdmin();
    const cleanSlug = ctx.data?.slug?.trim().toLowerCase();
    const cleanDomain = ctx.data?.domain?.trim().toLowerCase();

    let query = supabaseAdmin.from('lojas_afiliados').select('*');
    if (cleanSlug) {
      query = query.eq('slug', cleanSlug);
    } else if (cleanDomain) {
      query = query.eq('dominio_customizado', cleanDomain);
    } else {
      return { success: false, store: null };
    }

    const { data, error } = await query.maybeSingle();
    if (error || !data) {
      return { success: false, store: null, error: error?.message };
    }
    return { success: true, store: sanitizePublicStoreRow(data) };
  });

function normalizeStringArray(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return values
    .map((v) => String(v || '').trim())
    .filter((v) => v.length > 0);
}

export const listKnownErrorsServerFn = createServerFn({ method: 'POST' })
  .inputValidator((data: { authToken?: string }) => data)
  .handler(async (ctx) => {
    await requireSuperAdminAuth(ctx.data?.authToken);
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from('saas_known_errors')
      .select('*')
      .order('updated_at', { ascending: false });

    if (error) {
      return { success: false, items: [] as KnownErrorRecord[], error: error.message };
    }

    return { success: true, items: (data || []) as KnownErrorRecord[] };
  });

export const upsertKnownErrorServerFn = createServerFn({ method: 'POST' })
  .inputValidator((data: { authToken?: string; payload: UpsertKnownErrorInput }) => data)
  .handler(async (ctx) => {
    await requireSuperAdminAuth(ctx.data?.authToken);
    const supabase = getSupabaseAdmin();
    const payload = ctx.data?.payload;

    if (!payload || !payload.title?.trim() || !payload.symptoms?.trim()) {
      return { success: false, item: null as KnownErrorRecord | null, error: 'Título e sintomas são obrigatórios.' };
    }

    const baseRecord = {
      title: payload.title.trim(),
      category: String(payload.category || 'Banco / RLS').trim(),
      severity: payload.severity || 'media',
      status: payload.status || 'resolvido',
      symptoms: payload.symptoms.trim(),
      workaround: String(payload.workaround || '').trim(),
      root_cause: String(payload.root_cause || '').trim(),
      permanent_fix: String(payload.permanent_fix || '').trim(),
      affected_files: normalizeStringArray(payload.affected_files),
      tags: normalizeStringArray(payload.tags),
      updated_at: new Date().toISOString(),
    };

    if (payload.id) {
      const { data, error } = await supabase
        .from('saas_known_errors')
        .update(baseRecord)
        .eq('id', payload.id)
        .select('*')
        .single();

      if (error || !data) {
        return { success: false, item: null as KnownErrorRecord | null, error: error?.message || 'Erro ao atualizar registro.' };
      }

      return { success: true, item: data as KnownErrorRecord };
    }

    const { data: existingRows, error: fetchError } = await supabase
      .from('saas_known_errors')
      .select('code');

    if (fetchError) {
      return { success: false, item: null as KnownErrorRecord | null, error: fetchError.message };
    }

    const nextCode = generateNextKnownErrorCode(
      (existingRows || []).map((row) => String(row.code || ''))
    );

    const { data, error } = await supabase
      .from('saas_known_errors')
      .insert({
        code: nextCode,
        ...baseRecord,
        recurrence_count: 1,
      })
      .select('*')
      .single();

    if (error || !data) {
      return { success: false, item: null as KnownErrorRecord | null, error: error?.message || 'Erro ao criar registro.' };
    }

    return { success: true, item: data as KnownErrorRecord };
  });

export const incrementKnownErrorRecurrenceServerFn = createServerFn({ method: 'POST' })
  .inputValidator((data: { authToken?: string; id: string }) => data)
  .handler(async (ctx) => {
    await requireSuperAdminAuth(ctx.data?.authToken);
    const supabase = getSupabaseAdmin();
    const id = String(ctx.data?.id || '').trim();

    if (!id) {
      return { success: false, item: null as KnownErrorRecord | null, error: 'ID inválido.' };
    }

    const { data: existing, error: readError } = await supabase
      .from('saas_known_errors')
      .select('recurrence_count')
      .eq('id', id)
      .single();

    if (readError || !existing) {
      return { success: false, item: null as KnownErrorRecord | null, error: readError?.message || 'Registro não encontrado.' };
    }

    const nextCount = Number(existing.recurrence_count || 0) + 1;
    const { data, error } = await supabase
      .from('saas_known_errors')
      .update({
        recurrence_count: nextCount,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*')
      .single();

    if (error || !data) {
      return { success: false, item: null as KnownErrorRecord | null, error: error?.message || 'Erro ao incrementar ocorrência.' };
    }

    return { success: true, item: data as KnownErrorRecord };
  });
