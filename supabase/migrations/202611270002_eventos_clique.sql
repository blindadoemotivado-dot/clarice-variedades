-- ==============================================================================
-- Tabela de Controle de Cliques e Funil em /criar-loja
-- Arquivo: supabase/migrations/202611270002_eventos_clique.sql
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.eventos_clique (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  rota text NOT NULL,
  evento text NOT NULL,
  rotulo text NOT NULL,
  plano text NULL,
  utm_source text NULL,
  utm_medium text NULL,
  utm_campaign text NULL,
  utm_content text NULL,
  session_id text NOT NULL,
  device_width int NOT NULL DEFAULT 0,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_eventos_clique_rota_created_at
  ON public.eventos_clique (rota, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_eventos_clique_evento_created_at
  ON public.eventos_clique (evento, created_at DESC);

ALTER TABLE public.eventos_clique ENABLE ROW LEVEL SECURITY;

-- Permite INSERT público (anon e authenticated) apenas com campos obrigatórios válidos
DROP POLICY IF EXISTS "Permitir insert publico valido em eventos_clique" ON public.eventos_clique;
CREATE POLICY "Permitir insert publico valido em eventos_clique"
  ON public.eventos_clique
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    char_length(trim(rota)) > 0
    AND char_length(trim(rota)) <= 120
    AND char_length(trim(evento)) > 0
    AND char_length(trim(evento)) <= 80
    AND char_length(trim(rotulo)) > 0
    AND char_length(trim(rotulo)) <= 160
    AND char_length(trim(session_id)) > 0
    AND char_length(trim(session_id)) <= 120
    AND device_width >= 0
    AND device_width <= 10000
    AND (plano IS NULL OR plano IN ('start', 'pro', 'advanced'))
  );

-- Leitura restrita exclusivamente a usuários autenticados / admin (service_role bypassa RLS)
DROP POLICY IF EXISTS "Permitir leitura de eventos_clique para autenticados" ON public.eventos_clique;
CREATE POLICY "Permitir leitura de eventos_clique para autenticados"
  ON public.eventos_clique
  FOR SELECT
  TO authenticated
  USING (true);
