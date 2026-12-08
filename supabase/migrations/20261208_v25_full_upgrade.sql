-- =============================================================================
-- GESTÃO PATRIMONIAL v2.5 — MIGRATION CANÔNICA DE CORREÇÕES P0, RLS E EVOLUÇÃO
-- Idempotente e 100% segura para rodar em banco zerado ou com dados existentes.
-- =============================================================================

-- 1. EMPRÉSTIMOS: Juros Antecipados, Multa/Mora, Rolagem e Abatimento de Principal
ALTER TABLE IF EXISTS public.emprestimos
    ADD COLUMN IF NOT EXISTS juros_antecipados BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS multa_atraso_pct NUMERIC(6,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS juros_mora_dia_pct NUMERIC(6,4) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS contrato_origem_id UUID REFERENCES public.emprestimos(id) ON DELETE SET NULL;

ALTER TABLE IF EXISTS public.emprestimo_meses
    ADD COLUMN IF NOT EXISTS data_vencimento DATE,
    ADD COLUMN IF NOT EXISTS auto_quitado BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS public.emprestimo_amortizacoes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    emprestimo_id UUID NOT NULL REFERENCES public.emprestimos(id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    valor_amortizado NUMERIC(14,2) NOT NULL CHECK (valor_amortizado > 0),
    data_amortizacao DATE NOT NULL DEFAULT CURRENT_DATE,
    observacao TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_emp_amort_emp_date
    ON public.emprestimo_amortizacoes(emprestimo_id, data_amortizacao ASC);
CREATE INDEX IF NOT EXISTS idx_emp_amort_user
    ON public.emprestimo_amortizacoes(user_id);

ALTER TABLE public.emprestimo_amortizacoes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users manage own emprestimo_amortizacoes" ON public.emprestimo_amortizacoes;
CREATE POLICY "Users manage own emprestimo_amortizacoes"
    ON public.emprestimo_amortizacoes
    FOR ALL TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

-- 2. IMÓVEIS: Valor de Mercado (Cap Rate vs CDI), Reajuste, Fim de Contrato e Multa/Mora
ALTER TABLE IF EXISTS public.imoveis
    ADD COLUMN IF NOT EXISTS data_inicio_contrato DATE,
    ADD COLUMN IF NOT EXISTS data_fim_contrato DATE,
    ADD COLUMN IF NOT EXISTS observacoes TEXT,
    ADD COLUMN IF NOT EXISTS valor_mercado NUMERIC(14,2),
    ADD COLUMN IF NOT EXISTS indice_reajuste VARCHAR(20) DEFAULT 'IPCA',
    ADD COLUMN IF NOT EXISTS multa_atraso_pct NUMERIC(6,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS juros_mora_dia_pct NUMERIC(6,4) NOT NULL DEFAULT 0;

-- Remover eventuais duplicatas antigas de (imovel_id, mes_referencia) antes do índice único
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'imoveis_pagamentos') THEN
        DELETE FROM public.imoveis_pagamentos a
        USING public.imoveis_pagamentos b
        WHERE a.imovel_id = b.imovel_id
          AND left(a.mes_referencia, 7) = left(b.mes_referencia, 7)
          AND a.id <> b.id
          AND (
              (b.status = 'pago' AND a.status <> 'pago')
              OR (a.status = b.status AND a.ctid < b.ctid)
          );

        UPDATE public.imoveis_pagamentos
        SET mes_referencia = left(mes_referencia, 7)
        WHERE length(mes_referencia) > 7;
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_imoveis_pagamentos_imovel_mes
    ON public.imoveis_pagamentos(imovel_id, mes_referencia);

-- 3. CAPITAL CORE BANKING: Correções P0 de Schema, Escala IOF/IR e Índices
ALTER TABLE IF EXISTS public.divergence_metrics
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE IF EXISTS public.investment_lots
    ADD COLUMN IF NOT EXISTS closed_at DATE;

ALTER TABLE IF EXISTS public.tax_rules_config
    ADD COLUMN IF NOT EXISTS is_iof_exempt BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS is_ir_exempt BOOLEAN NOT NULL DEFAULT FALSE;

-- Normalizar tabela STANDARD_CDB_IOF_IR de decimais (0.96 / 0.225) para percentuais reais (96 / 22.5) + 30 dias completos
UPDATE public.tax_rules_config
SET
    iof_table_json = '{"1":96,"2":93,"3":90,"4":86,"5":83,"6":80,"7":76,"8":73,"9":70,"10":66,"11":63,"12":60,"13":56,"14":53,"15":50,"16":46,"17":43,"18":40,"19":36,"20":33,"21":30,"22":26,"23":23,"24":20,"25":16,"26":13,"27":10,"28":6,"29":3,"30":0}'::jsonb,
    ir_table_json = '[{"max_days":180,"rate":22.5},{"max_days":360,"rate":20},{"max_days":720,"rate":17.5},{"max_days":999999,"rate":15}]'::jsonb,
    is_iof_exempt = FALSE,
    is_ir_exempt = FALSE
WHERE code = 'STANDARD_CDB_IOF_IR';

UPDATE public.tax_rules_config
SET is_iof_exempt = TRUE, is_ir_exempt = FALSE,
    iof_table_json = '{}'::jsonb,
    ir_table_json = '[{"max_days":180,"rate":22.5},{"max_days":360,"rate":20},{"max_days":720,"rate":17.5},{"max_days":999999,"rate":15}]'::jsonb
WHERE code ILIKE '%NO_IOF%';

UPDATE public.tax_rules_config
SET is_iof_exempt = TRUE, is_ir_exempt = TRUE,
    iof_table_json = '{}'::jsonb,
    ir_table_json = '[]'::jsonb
WHERE code ILIKE '%EXEMPT%' AND code NOT ILIKE '%NO_IOF%';

-- Corrigir cor do Mercado Pago caso esteja com roxo do Nubank
UPDATE public.banks
SET brand_color = '#009ee3'
WHERE lower(name) LIKE '%mercado pago%' AND brand_color = '#820ad1';

-- Índices adicionais de performance
CREATE INDEX IF NOT EXISTS idx_daily_rates_indexer_date
    ON public.daily_rates(indexer_code, reference_date DESC);
CREATE INDEX IF NOT EXISTS idx_divergence_metrics_user_date
    ON public.divergence_metrics(user_id, check_date DESC);
CREATE INDEX IF NOT EXISTS idx_investment_lots_user_deposit
    ON public.investment_lots(user_id, deposit_date ASC, created_at ASC);

-- 4. CORREÇÃO P0 DE RLS: Fechar vazamento cross-tenant em daily_snapshots, ledger_entries e withdrawals
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'daily_snapshots') THEN
        ALTER TABLE public.daily_snapshots ENABLE ROW LEVEL SECURITY;
        DROP POLICY IF EXISTS "capital_auth_read_daily_snapshots" ON public.daily_snapshots;
        DROP POLICY IF EXISTS "capital_user_isolation_daily_snapshots" ON public.daily_snapshots;
        CREATE POLICY "capital_user_isolation_daily_snapshots"
            ON public.daily_snapshots
            FOR ALL TO authenticated
            USING (
                EXISTS (
                    SELECT 1 FROM public.investment_lots l
                    WHERE l.id = daily_snapshots.lot_id
                      AND l.user_id = auth.uid()
                )
            )
            WITH CHECK (
                EXISTS (
                    SELECT 1 FROM public.investment_lots l
                    WHERE l.id = daily_snapshots.lot_id
                      AND l.user_id = auth.uid()
                )
            );
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'ledger_entries') THEN
        ALTER TABLE public.ledger_entries ENABLE ROW LEVEL SECURITY;
        DROP POLICY IF EXISTS "capital_auth_read_ledger_entries" ON public.ledger_entries;
        DROP POLICY IF EXISTS "capital_user_isolation_ledger_entries" ON public.ledger_entries;
        CREATE POLICY "capital_user_isolation_ledger_entries"
            ON public.ledger_entries
            FOR ALL TO authenticated
            USING (
                EXISTS (
                    SELECT 1 FROM public.ledger_transactions t
                    WHERE t.id = ledger_entries.transaction_id
                      AND t.user_id = auth.uid()
                )
            )
            WITH CHECK (
                EXISTS (
                    SELECT 1 FROM public.ledger_transactions t
                    WHERE t.id = ledger_entries.transaction_id
                      AND t.user_id = auth.uid()
                )
            );
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'withdrawals') THEN
        ALTER TABLE public.withdrawals ENABLE ROW LEVEL SECURITY;
        DROP POLICY IF EXISTS "capital_user_isolation_withdrawals" ON public.withdrawals;
        CREATE POLICY "capital_user_isolation_withdrawals"
            ON public.withdrawals
            FOR ALL TO authenticated
            USING (
                EXISTS (
                    SELECT 1 FROM public.investment_lots l
                    WHERE l.id = withdrawals.lot_id
                      AND l.user_id = auth.uid()
                )
            )
            WITH CHECK (
                EXISTS (
                    SELECT 1 FROM public.investment_lots l
                    WHERE l.id = withdrawals.lot_id
                      AND l.user_id = auth.uid()
                )
            );
    END IF;
END $$;

-- 5. VIEW dashboard_lucro_mensal v2.5 (corrige lucro Cartão NIS + inclui Juros Antecipados!)
DROP VIEW IF EXISTS public.dashboard_lucro_mensal CASCADE;

CREATE VIEW public.dashboard_lucro_mensal
WITH (security_invoker = true)
AS
WITH current_month AS (
    SELECT to_char((NOW() AT TIME ZONE 'America/Sao_Paulo'), 'YYYY-MM') AS ym
),
alugueis AS (
    SELECT COALESCE(SUM(
        CASE WHEN COALESCE(ip.valor, 0) > 0 THEN ip.valor ELSE COALESCE(i.valor_aluguel, 0) END
    ), 0)::NUMERIC AS total
    FROM public.imoveis_pagamentos ip
    LEFT JOIN public.imoveis i ON i.id = ip.imovel_id
    CROSS JOIN current_month cm
    WHERE ip.user_id = auth.uid()
      AND ip.status = 'pago'
      AND left(ip.mes_referencia, 7) = cm.ym
),
gastos AS (
    SELECT COALESCE(SUM(ig.valor), 0)::NUMERIC AS total
    FROM public.imoveis_gastos ig
    CROSS JOIN current_month cm
    WHERE ig.user_id = auth.uid()
      AND to_char(ig.mes_ref, 'YYYY-MM') = cm.ym
),
-- Modelo 2 (comum mensal): 100% de valor_juros é lucro
juros_mensais_comum AS (
    SELECT COALESCE(SUM(em.valor_juros), 0)::NUMERIC AS total
    FROM public.emprestimo_meses em
    JOIN public.emprestimos e ON e.id = em.emprestimo_id
    CROSS JOIN current_month cm
    WHERE em.user_id = auth.uid()
      AND em.pago = true
      AND COALESCE(e.tipo, 'comum') <> 'cartao'
      AND COALESCE(e.cobranca_mensal, false) = true
      AND (
          (em.pago_em IS NOT NULL AND to_char((em.pago_em AT TIME ZONE 'America/Sao_Paulo'), 'YYYY-MM') = cm.ym)
          OR (em.pago_em IS NULL AND left(em.mes_referencia, 7) = cm.ym)
      )
),
-- Cartão NIS: soma apenas a parcela proporcional de LUCRO (não o retorno do principal!)
lucro_mensal_cartao AS (
    SELECT COALESCE(SUM(
        CASE
            WHEN COALESCE(e.cartao_quantidade_meses, 0) > 0
            THEN GREATEST(0, (COALESCE(e.cartao_valor_retirada, 0) * e.cartao_quantidade_meses - COALESCE(e.valor_emprestado, 0)) / e.cartao_quantidade_meses)
            ELSE 0
        END
    ), 0)::NUMERIC AS total
    FROM public.emprestimo_meses em
    JOIN public.emprestimos e ON e.id = em.emprestimo_id
    CROSS JOIN current_month cm
    WHERE em.user_id = auth.uid()
      AND em.pago = true
      AND e.tipo = 'cartao'
      AND (
          (em.pago_em IS NOT NULL AND to_char((em.pago_em AT TIME ZONE 'America/Sao_Paulo'), 'YYYY-MM') = cm.ym)
          OR (em.pago_em IS NULL AND left(em.mes_referencia, 7) = cm.ym)
      )
),
-- Pagamento Único pós-fixado: lucro contabilizado na quitação
juros_quitados_unicos AS (
    SELECT COALESCE(SUM(e.juros_total_contratado), 0)::NUMERIC AS total
    FROM public.emprestimos e
    CROSS JOIN current_month cm
    WHERE e.user_id = auth.uid()
      AND COALESCE(e.tipo, 'comum') <> 'cartao'
      AND COALESCE(e.cobranca_mensal, false) = false
      AND COALESCE(e.juros_antecipados, false) = false
      AND e.status = 'pago'
      AND (
          (e.data_pagamento IS NOT NULL AND to_char((e.data_pagamento AT TIME ZONE 'America/Sao_Paulo'), 'YYYY-MM') = cm.ym)
          OR (e.data_pagamento IS NULL AND to_char(e.data_fim, 'YYYY-MM') = cm.ym)
      )
),
-- Juros Antecipados (descontados na hora): lucro garantido no mês da data_inicio!
juros_antecipados_mes AS (
    SELECT COALESCE(SUM(e.juros_total_contratado), 0)::NUMERIC AS total
    FROM public.emprestimos e
    CROSS JOIN current_month cm
    WHERE e.user_id = auth.uid()
      AND COALESCE(e.tipo, 'comum') <> 'cartao'
      AND COALESCE(e.juros_antecipados, false) = true
      AND to_char(e.data_inicio, 'YYYY-MM') = cm.ym
)
SELECT
    alugueis.total AS alugueis_pagos_mes,
    gastos.total AS gastos_mes,
    ROUND(juros_mensais_comum.total + lucro_mensal_cartao.total + juros_quitados_unicos.total + juros_antecipados_mes.total, 2) AS juros_recebidos_mes,
    ROUND(alugueis.total - gastos.total + juros_mensais_comum.total + lucro_mensal_cartao.total + juros_quitados_unicos.total + juros_antecipados_mes.total, 2) AS lucro_liquido_mes
FROM alugueis, gastos, juros_mensais_comum, lucro_mensal_cartao, juros_quitados_unicos, juros_antecipados_mes;

GRANT SELECT ON public.dashboard_lucro_mensal TO authenticated;
