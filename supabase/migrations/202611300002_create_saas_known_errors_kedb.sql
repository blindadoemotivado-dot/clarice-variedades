-- ==============================================================================
-- Migração: Base de Erros Conhecidos ITIL (KEDB - Known Error Database)
-- Acesso exclusivo via SUPABASE_SERVICE_ROLE_KEY no painel Super Admin
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.saas_known_errors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL CHECK (
    category IN (
      'Banco / RLS',
      'Multi-Tenant',
      'Links / Afiliados',
      'Auth / Sessão',
      'UI / Mobile',
      'Deploy / Build'
    )
  ),
  severity TEXT NOT NULL DEFAULT 'media' CHECK (
    severity IN ('critica', 'alta', 'media', 'baixa')
  ),
  status TEXT NOT NULL DEFAULT 'resolvido' CHECK (
    status IN ('resolvido', 'contorno', 'investigando')
  ),
  symptoms TEXT NOT NULL,
  workaround TEXT,
  root_cause TEXT NOT NULL,
  permanent_fix TEXT NOT NULL,
  affected_files TEXT[] NOT NULL DEFAULT '{}',
  tags TEXT[] NOT NULL DEFAULT '{}',
  recurrence_count INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_known_errors_code
  ON public.saas_known_errors (code);

CREATE INDEX IF NOT EXISTS idx_saas_known_errors_category
  ON public.saas_known_errors (category);

ALTER TABLE public.saas_known_errors ENABLE ROW LEVEL SECURITY;

-- Sem políticas para anon ou authenticated: acesso estrito via service_role

INSERT INTO public.saas_known_errors (
  code,
  title,
  category,
  severity,
  status,
  symptoms,
  workaround,
  root_cause,
  permanent_fix,
  affected_files,
  tags,
  recurrence_count
)
VALUES
  (
    'KE-001',
    'Falso positivo ao cadastrar produto (toast verde sem gravar no Supabase)',
    'Banco / RLS',
    'critica',
    'resolvido',
    'Formulário limpa e exibe sucesso mas produto não aparece na vitrine nem no banco.',
    'Clicar em Sair e entrar novamente no /admin para renovar o authToken.',
    'toast.success disparado antes da confirmação do insert no banco e sessão antiga bloqueada por RLS.',
    'lojistaSaveProductServerFn retornando .select(''*'').single() e handleSaveProduct bloqueando feedback positivo até receber id real do banco (commits 6c6d04d, 3bb86cb).',
    ARRAY['src/routes/admin.tsx', 'src/services/superAdminServerFn.ts'],
    ARRAY['rls', 'falso-positivo', 'produtos_clarice', 'insert'],
    1
  ),
  (
    'KE-002',
    'Vitrine de parceiro exibindo ''essa loja não existe'' em aba anônima ou puxando marca Clarice',
    'Multi-Tenant',
    'critica',
    'resolvido',
    'Vitrine funciona logado no admin mas falha para clientes deslogados.',
    'Validar slug com /?loja=slug.',
    'RLS bloqueando leitura pública em lojas_afiliados e fallbacks hardcoded para ''clarice''.',
    'Leitura sanitizada via sanitizePublicStoreRow e suporte unificado a /?loja=slug e /loja/slug (commit fd669cc).',
    ARRAY['src/services/tenantService.ts', 'src/hooks/use-tenant.ts', 'src/routes/index.tsx', 'src/components/store/HeroBanner.tsx'],
    ARRAY['multi-tenant', 'anon', 'vitrine', '404'],
    1
  ),
  (
    'KE-003',
    'URL longa do Mercado Livre copiada no PC sem comissão e retornando título genérico ''Mercado Livre''',
    'Links / Afiliados',
    'alta',
    'resolvido',
    'Lojista cola URL da barra do navegador (/p/MLB...), link vai sem matt_word e extração retorna título genérico ou 403.',
    'Copiar link curto meli.la/... pelo app do celular ou preencher título/preço/foto manualmente.',
    'URLs de catálogo /p/MLB... ativam página anti-bot e não carregam parâmetros de afiliado do navegador.',
    'normalizeAffiliateProductUrl injetando matt_word/matt_tool da loja, rejeição de título genérico e fallback pelo slug/wid (commits 9fe9693, 3bb86cb).',
    ARRAY['src/utils/affiliateLinkNormalizer.ts', 'src/services/productMetadataServerFn.ts', 'src/routes/admin.tsx'],
    ARRAY['mercadolivre', 'matt_word', 'matt_tool', 'pc', 'wid'],
    1
  ),
  (
    'KE-004',
    'Autofill do navegador preenchendo e-mail no campo ID de Afiliado Shopee',
    'Auth / Sessão',
    'media',
    'resolvido',
    'Campo numérico da Shopee aparece preenchido com e-mail pessoal e falha ao salvar.',
    'Apagar o e-mail manualmente no campo antes de clicar em Salvar.',
    'Navegador aplicando autofill de credenciais por falta de atributos autoComplete.',
    'autoComplete="off" / new-password nos inputs de LojistaStoreSettings.tsx (commit a709fea).',
    ARRAY['src/components/admin/LojistaStoreSettings.tsx'],
    ARRAY['autofill', 'shopee', 'credenciais'],
    1
  ),
  (
    'KE-005',
    'Lista ''Produtos da Minha Loja'' vazia ou mostrando itens errados no Modo Suporte',
    'Multi-Tenant',
    'alta',
    'resolvido',
    'Ao acessar loja parceira como Super Admin, contador mostra itens da loja principal em vez do parceiro.',
    'Recarregar após selecionar a loja.',
    'Filtro usando loggedStore?.slug || ''clarice'' em vez de activeStore.slug.',
    'Unificação de activeStore.slug na listagem do /admin (commit 3bb86cb).',
    ARRAY['src/routes/admin.tsx'],
    ARRAY['modo-suporte', 'impersonatedStore', 'activeStore'],
    1
  )
ON CONFLICT (code) DO NOTHING;
