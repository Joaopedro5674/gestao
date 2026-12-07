-- =============================================================================
-- GESTÃO PATRIMONIAL — MIGRATION CANÔNICA DE HARDENING, INTEGRIDADE E RLS
-- Idempotente e segura para rodar sobre a base existente sem perder dados.
-- =============================================================================

-- 1. Colunas complementares em tabelas existentes (idempotente)
ALTER TABLE IF EXISTS public.imoveis
    ADD COLUMN IF NOT EXISTS data_inicio_contrato DATE,
    ADD COLUMN IF NOT EXISTS observacoes TEXT;

ALTER TABLE IF EXISTS public.emprestimo_meses
    ADD COLUMN IF NOT EXISTS data_vencimento DATE;

ALTER TABLE IF EXISTS public.cron_logs
    ADD COLUMN IF NOT EXISTS type TEXT DEFAULT 'anti_hibernation',
    ADD COLUMN IF NOT EXISTS message TEXT;

-- Garantir colunas canônicas em daily_rates (compatível com schema original do Core Banking)
CREATE TABLE IF NOT EXISTS public.daily_rates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reference_date DATE NOT NULL,
    indexer_code VARCHAR(20) NOT NULL DEFAULT 'CDI',
    annual_rate NUMERIC(10,4) NOT NULL,
    daily_factor NUMERIC(18,12) NOT NULL,
    source_name VARCHAR(60) DEFAULT 'BCB_SGS_12',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(reference_date, indexer_code)
);

ALTER TABLE IF EXISTS public.daily_rates
    ADD COLUMN IF NOT EXISTS source_name VARCHAR(60) DEFAULT 'BCB_SGS_12';

-- 2. Índices de performance nas FKs e filtros frequentes
CREATE INDEX IF NOT EXISTS idx_imoveis_user_ativo ON public.imoveis(user_id, ativo);
CREATE INDEX IF NOT EXISTS idx_imoveis_pagamentos_user_mes ON public.imoveis_pagamentos(user_id, mes_referencia);
CREATE INDEX IF NOT EXISTS idx_imoveis_pagamentos_imovel_mes ON public.imoveis_pagamentos(imovel_id, mes_referencia);
CREATE INDEX IF NOT EXISTS idx_imoveis_gastos_user_mes ON public.imoveis_gastos(user_id, mes_ref);
CREATE INDEX IF NOT EXISTS idx_imoveis_gastos_imovel ON public.imoveis_gastos(imovel_id);
CREATE INDEX IF NOT EXISTS idx_emprestimos_user_status ON public.emprestimos(user_id, status);
CREATE INDEX IF NOT EXISTS idx_emprestimo_meses_emp_ref ON public.emprestimo_meses(emprestimo_id, mes_referencia);
CREATE INDEX IF NOT EXISTS idx_emprestimo_meses_user_pago ON public.emprestimo_meses(user_id, pago);
CREATE INDEX IF NOT EXISTS idx_cron_logs_executed_at ON public.cron_logs(executed_at DESC);
CREATE INDEX IF NOT EXISTS idx_investment_lots_user_status ON public.investment_lots(user_id, status);
CREATE INDEX IF NOT EXISTS idx_withdrawals_lot_date ON public.withdrawals(lot_id, withdrawal_date);
CREATE INDEX IF NOT EXISTS idx_daily_snapshots_date ON public.daily_snapshots(snapshot_date DESC);

-- 3. Hardening da View dashboard_lucro_mensal (SECURITY INVOKER + filtro por usuário)
-- Agora inclui juros mensais pagos E juros de empréstimos comuns quitados no mês!
DROP VIEW IF EXISTS public.dashboard_lucro_mensal CASCADE;

CREATE VIEW public.dashboard_lucro_mensal
WITH (security_invoker = true)
AS
WITH current_month AS (
    SELECT
        to_char((NOW() AT TIME ZONE 'America/Sao_Paulo'), 'YYYY-MM') AS ym,
        date_trunc('month', (NOW() AT TIME ZONE 'America/Sao_Paulo'))::date AS month_start,
        (date_trunc('month', (NOW() AT TIME ZONE 'America/Sao_Paulo')) + interval '1 month' - interval '1 day')::date AS month_end
),
alugueis AS (
    SELECT COALESCE(SUM(ip.valor), 0)::NUMERIC AS total
    FROM public.imoveis_pagamentos ip, current_month cm
    WHERE ip.user_id = auth.uid()
      AND ip.status = 'pago'
      AND left(ip.mes_referencia, 7) = cm.ym
),
gastos AS (
    SELECT COALESCE(SUM(ig.valor), 0)::NUMERIC AS total
    FROM public.imoveis_gastos ig, current_month cm
    WHERE ig.user_id = auth.uid()
      AND to_char(ig.mes_ref, 'YYYY-MM') = cm.ym
),
juros_mensais AS (
    SELECT COALESCE(SUM(em.valor_juros), 0)::NUMERIC AS total
    FROM public.emprestimo_meses em
    JOIN public.emprestimos e ON e.id = em.emprestimo_id
    CROSS JOIN current_month cm
    WHERE em.user_id = auth.uid()
      AND em.pago = true
      AND (
          (em.pago_em IS NOT NULL AND to_char((em.pago_em AT TIME ZONE 'America/Sao_Paulo'), 'YYYY-MM') = cm.ym)
          OR (em.pago_em IS NULL AND em.mes_referencia = cm.ym)
      )
      AND COALESCE(e.cobranca_mensal, false) = true
),
juros_quitados_unicos AS (
    SELECT COALESCE(SUM(e.juros_total_contratado), 0)::NUMERIC AS total
    FROM public.emprestimos e, current_month cm
    WHERE e.user_id = auth.uid()
      AND e.status = 'pago'
      AND COALESCE(e.cobranca_mensal, false) = false
      AND e.data_pagamento IS NOT NULL
      AND to_char((e.data_pagamento AT TIME ZONE 'America/Sao_Paulo'), 'YYYY-MM') = cm.ym
)
SELECT
    alugueis.total AS alugueis_pagos_mes,
    gastos.total AS gastos_mes,
    (juros_mensais.total + juros_quitados_unicos.total) AS juros_recebidos_mes,
    (alugueis.total - gastos.total + juros_mensais.total + juros_quitados_unicos.total) AS lucro_liquido_mes
FROM alugueis, gastos, juros_mensais, juros_quitados_unicos;

GRANT SELECT ON public.dashboard_lucro_mensal TO authenticated;

-- 4. Hardening de cron_logs (remove acesso anônimo de escrita/leitura)
ALTER TABLE IF EXISTS public.cron_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Permitir leitura de logs para todos" ON public.cron_logs;
DROP POLICY IF EXISTS "Permitir insercao de logs pelo sistema" ON public.cron_logs;
DROP POLICY IF EXISTS "cron_logs_read_authenticated" ON public.cron_logs;
CREATE POLICY "cron_logs_read_authenticated"
    ON public.cron_logs FOR SELECT TO authenticated USING (true);

-- 5. Hardening de RLS em todas as tabelas do domínio principal
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY['imoveis', 'imoveis_pagamentos', 'imoveis_gastos', 'emprestimos', 'emprestimo_meses']
    LOOP
        EXECUTE format('ALTER TABLE IF EXISTS public.%I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('DROP POLICY IF EXISTS "Users manage own %I" ON public.%I', tbl, tbl);
        EXECUTE format(
            'CREATE POLICY "Users manage own %I" ON public.%I FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id)',
            tbl, tbl
        );
    END LOOP;
END $$;

-- 6. Hardening de RLS nas tabelas do Core Banking (Capital)
DO $$
DECLARE
    user_tbl TEXT;
    catalog_tbl TEXT;
BEGIN
    FOREACH user_tbl IN ARRAY ARRAY['investment_lots', 'withdrawals', 'divergence_metrics', 'ledger_accounts', 'ledger_transactions']
    LOOP
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = user_tbl) THEN
            EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', user_tbl);
            EXECUTE format('DROP POLICY IF EXISTS "capital_user_isolation_%I" ON public.%I', user_tbl, user_tbl);
            IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = user_tbl AND column_name = 'user_id'
            ) THEN
                EXECUTE format(
                    'CREATE POLICY "capital_user_isolation_%I" ON public.%I FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id)',
                    user_tbl, user_tbl
                );
            END IF;
        END IF;
    END LOOP;

    FOREACH catalog_tbl IN ARRAY ARRAY['banks', 'products', 'product_rule_versions', 'tax_rules_config', 'daily_rates', 'holidays', 'daily_snapshots', 'ledger_entries']
    LOOP
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = catalog_tbl) THEN
            EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', catalog_tbl);
            EXECUTE format('DROP POLICY IF EXISTS "capital_auth_read_%I" ON public.%I', catalog_tbl, catalog_tbl);
            EXECUTE format(
                'CREATE POLICY "capital_auth_read_%I" ON public.%I FOR SELECT TO authenticated USING (true)',
                catalog_tbl, catalog_tbl
            );
        END IF;
    END LOOP;
END $$;

-- 7. Ajuste seguro de calendario_nis (leitura/escrita apenas autenticado)
ALTER TABLE IF EXISTS public.calendario_nis ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow all authenticated users to read calendario_nis" ON public.calendario_nis;
DROP POLICY IF EXISTS "Allow all authenticated users to update calendario_nis" ON public.calendario_nis;
DROP POLICY IF EXISTS "nis_authenticated_access" ON public.calendario_nis;
CREATE POLICY "nis_authenticated_access"
    ON public.calendario_nis FOR ALL TO authenticated USING (true) WITH CHECK (true);
