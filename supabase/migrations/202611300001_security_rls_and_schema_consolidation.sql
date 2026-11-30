-- ==============================================================================
-- Migração: Consolidação de Schema, Blindagem de RLS e Storage
-- Data: 2026-11-30
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. TABELAS E COLUNAS FALTANTES REFERENCIADAS PELO SISTEMA
-- ------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.store_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  affiliate_tag TEXT,
  whatsapp_number TEXT,
  whatsapp_group_url TEXT,
  admin_pin_hash TEXT,
  general_affiliate_url TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.system_settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.lojas_afiliados
  ADD COLUMN IF NOT EXISTS ml_matt_tool TEXT,
  ADD COLUMN IF NOT EXISTS banner_url TEXT;

ALTER TABLE public.store_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Permitir leitura de store_settings para autenticados" ON public.store_settings;
DROP POLICY IF EXISTS "Permitir modificacao de store_settings para autenticados" ON public.store_settings;
CREATE POLICY "Permitir modificacao de store_settings para autenticados"
  ON public.store_settings FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Permitir modificacao de system_settings para autenticados" ON public.system_settings;
CREATE POLICY "Permitir modificacao de system_settings para autenticados"
  ON public.system_settings FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

-- ------------------------------------------------------------------------------
-- 2. REMOÇÃO DE LEITURA ANÔNIMA DIRETA EM lojas_afiliados & VIEW PÚBLICA SEGURA
-- ------------------------------------------------------------------------------

-- Impede leitura anônima direta de owner_password, shopee_secret, cpf_cnpj, owner_email e asaas_*
DROP POLICY IF EXISTS "Permitir leitura geral de lojas_afiliados" ON public.lojas_afiliados;

-- Atualiza a view pública v_lojas_publicas apenas com colunas seguras para vitrine
CREATE OR REPLACE VIEW public.v_lojas_publicas AS
SELECT
  id,
  slug,
  nome_loja,
  subtitulo,
  cor_primaria,
  cor_destaque,
  logo_url,
  hero_mascote_url,
  banner_url,
  whatsapp_vip_url,
  instagram_url,
  plano,
  status_assinatura,
  vencimento_em,
  dominio_customizado,
  whatsapp_contato,
  created_at
FROM public.lojas_afiliados;

GRANT SELECT ON public.v_lojas_publicas TO anon, authenticated;

-- ------------------------------------------------------------------------------
-- 3. STORAGE BUCKETS: 'store-assets' (escrita restrita) e 'tutoriais'
-- ------------------------------------------------------------------------------

-- Remove políticas permissivas de escrita anônima no bucket store-assets
DROP POLICY IF EXISTS "Public Upload store-assets" ON storage.objects;
DROP POLICY IF EXISTS "Public Update store-assets" ON storage.objects;
DROP POLICY IF EXISTS "Public Delete store-assets" ON storage.objects;

DROP POLICY IF EXISTS "Authenticated Upload store-assets" ON storage.objects;
CREATE POLICY "Authenticated Upload store-assets"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'store-assets');

DROP POLICY IF EXISTS "Authenticated Update store-assets" ON storage.objects;
CREATE POLICY "Authenticated Update store-assets"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (bucket_id = 'store-assets')
  WITH CHECK (bucket_id = 'store-assets');

DROP POLICY IF EXISTS "Authenticated Delete store-assets" ON storage.objects;
CREATE POLICY "Authenticated Delete store-assets"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'store-assets');

-- Cria o bucket 'tutoriais' se ainda não existir
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'tutoriais',
  'tutoriais',
  true,
  104857600,
  ARRAY['video/mp4', 'video/webm', 'video/quicktime', 'application/json']
)
ON CONFLICT (id) DO UPDATE SET
  public = true,
  file_size_limit = 104857600,
  allowed_mime_types = ARRAY['video/mp4', 'video/webm', 'video/quicktime', 'application/json'];

DROP POLICY IF EXISTS "Public Access tutoriais" ON storage.objects;
CREATE POLICY "Public Access tutoriais"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'tutoriais');

DROP POLICY IF EXISTS "Authenticated Write tutoriais" ON storage.objects;
CREATE POLICY "Authenticated Write tutoriais"
  ON storage.objects FOR ALL
  TO authenticated
  USING (bucket_id = 'tutoriais')
  WITH CHECK (bucket_id = 'tutoriais');
