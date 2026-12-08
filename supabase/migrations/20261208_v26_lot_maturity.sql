-- ============================================================================
-- GESTÃO PATRIMONIAL v2.6 — VENCIMENTO & REAPLICAÇÃO AUTOMÁTICA DE LOTES RDB/CDB
-- 100% Idempotente e seguro para rodar no SQL Editor do Supabase
-- ============================================================================

-- 1. Prazo de vencimento padrão em dias corridos por produto (ex: 730 = 2 anos Nubank RDB, NULL = sem vencimento)
ALTER TABLE public.products
    ADD COLUMN IF NOT EXISTS maturity_days INTEGER;

COMMENT ON COLUMN public.products.maturity_days IS
    'Prazo de vencimento em dias corridos de cada depósito (ex: 730 = 2 anos nos RDBs Nubank; NULL = sem vencimento fixo).';

-- 2. Configura automaticamente 730 dias (2 anos) nas 3 caixinhas do Nubank já cadastradas
UPDATE public.products p
SET maturity_days = 730
FROM public.banks b
WHERE p.bank_id = b.id
  AND LOWER(b.name) LIKE '%nubank%'
  AND p.maturity_days IS NULL;
