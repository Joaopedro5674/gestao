import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { CalendarEngine } from '@/engine/calendarEngine';
import { IndexerEngine } from '@/engine/indexerEngine';
import { RuleEngine } from '@/engine/ruleEngine';
import { TaxEngine } from '@/engine/taxEngine';
import { RoundingEngine } from '@/engine/roundingEngine';
import { addDaysYmd, diffCalendarDays, formatDateBR, getTodayBRT, isValidYmd } from '@/utils/dateBrt';
import type {
    Bank,
    InvestmentLot,
    Product,
    ProductRuleVersion,
    TaxRulesConfig,
    Withdrawal,
} from '@/engine/types';
import type { CapitalBankSummary, CapitalLotSummary, CapitalSummarySnapshot } from '@/types';

const LEGACY_ZERO_UUID = '00000000-0000-0000-0000-000000000000';
const AUTO_SYNC_COOLDOWN_MS = 30 * 60 * 1000;
const autoSyncedRangeCache = new Map<string, number>();

export interface CapitalEvaluationContext {
    targetDate: string;
    cdiAnnualRate: number;
    cdiSource: string;
    calendarEngine: CalendarEngine;
    historicalRates: Map<string, number>;
    summary: CapitalSummarySnapshot;
    rawLots: InvestmentLot[];
    withdrawals: Withdrawal[];
    versionsMap: Map<string, ProductRuleVersion>;
}

/**
 * Resolve o CDI atual tentando BCB SGS 12 (com cache TTL 30m e timeout 3.5s) e fallback para daily_rates.
 */
export async function resolveCurrentCdi(forceRefresh: boolean = false): Promise<{ rate: number; dailyFactor?: number; date: string; source: string }> {
    const bcb = await IndexerEngine.fetchLatestCdiFromBCB(forceRefresh);
    if (bcb) return bcb;

    const { data: latestDb } = await supabaseAdmin
        .from('daily_rates')
        .select('annual_rate, daily_factor, reference_date')
        .eq('indexer_code', 'CDI')
        .order('reference_date', { ascending: false })
        .limit(1)
        .maybeSingle();

    if (latestDb?.annual_rate) {
        const dbFactor = Number(latestDb.daily_factor);
        return {
            rate: Number(latestDb.annual_rate),
            dailyFactor: Number.isFinite(dbFactor) && dbFactor > 1 ? dbFactor : undefined,
            date: String(latestDb.reference_date).slice(0, 10),
            source: 'DB_CACHE',
        };
    }

    return {
        rate: 14.15,
        date: getTodayBRT(),
        source: 'FALLBACK_DEFAULT',
    };
}

export function buildUserScopeOr(userId: string): string {
    return `user_id.eq.${userId},user_id.eq.${LEGACY_ZERO_UUID}`;
}

/**
 * Avalia toda a carteira de Capital em uma data de referência (hoje ou Time Machine).
 * v2.5: verifica todos os erros do banco, isola teto por (user_id, product_id), respeita closed_at,
 * calcula rendimento real do mês atual (total_monthly_yield_net), CDI médio ponderado e contagem regressiva de IR.
 */
export async function evaluateCapitalPortfolio(params: {
    userId?: string | null;
    targetDate?: string;
    includeClosedInRaw?: boolean;
    preloadedCdi?: { rate: number; dailyFactor?: number; date: string; source: string };
}): Promise<CapitalEvaluationContext> {
    const targetDate = (params.targetDate || getTodayBRT()).slice(0, 10);

    const [
        cdiInfo,
        banksRes,
        productsRes,
        versionsRes,
        taxRes,
        holidaysRes,
        ratesRes,
        lotsRes,
    ] = await Promise.all([
        params.preloadedCdi ? Promise.resolve(params.preloadedCdi) : resolveCurrentCdi(),
        supabaseAdmin.from('banks').select('*').order('name'),
        supabaseAdmin.from('products').select('*'),
        supabaseAdmin.from('product_rule_versions').select('*'),
        supabaseAdmin.from('tax_rules_config').select('*'),
        supabaseAdmin.from('holidays').select('holiday_date'),
        // Carrega daily_rates em janela segura (evita truncamento silencioso de 1.000 linhas do PostgREST em séries > 4 anos)
        (async () => {
            const allRows: Array<{ reference_date: string; annual_rate: number; daily_factor: number | null }> = [];
            const PAGE = 1000;
            for (let from = 0; from < 5000; from += PAGE) {
                const { data, error } = await supabaseAdmin
                    .from('daily_rates')
                    .select('reference_date, annual_rate, daily_factor')
                    .eq('indexer_code', 'CDI')
                    .order('reference_date', { ascending: true })
                    .range(from, from + PAGE - 1);
                if (error) return { data: allRows, error };
                if (!data || data.length === 0) break;
                allRows.push(...(data as Array<{ reference_date: string; annual_rate: number; daily_factor: number | null }>));
                if (data.length < PAGE) break;
            }
            return { data: allRows, error: null };
        })(),
        params.userId
            ? supabaseAdmin
                .from('investment_lots')
                .select('*')
                .or(buildUserScopeOr(params.userId))
                .order('deposit_date', { ascending: true })
                .order('created_at', { ascending: true })
                .order('id', { ascending: true })
            : supabaseAdmin
                .from('investment_lots')
                .select('*')
                .order('deposit_date', { ascending: true })
                .order('created_at', { ascending: true })
                .order('id', { ascending: true }),
    ]);

    const firstError =
        banksRes.error ||
        productsRes.error ||
        versionsRes.error ||
        taxRes.error ||
        lotsRes.error;
    if (firstError) {
        throw new Error(`Falha ao carregar carteira de Capital: ${firstError.message}`);
    }

    const banks = (banksRes.data || []) as Bank[];
    const products = (productsRes.data || []) as Product[];
    const versions = (versionsRes.data || []) as ProductRuleVersion[];
    const taxes = (taxRes.data || []) as TaxRulesConfig[];
    const allLots = (lotsRes.data || []) as InvestmentLot[];

    // Carrega withdrawals apenas dos lotes do usuário (evita full-table scan cross-tenant)
    const lotIds = allLots.map((l) => l.id);
    let allWithdrawals: Withdrawal[] = [];
    if (lotIds.length > 0) {
        const wRes = await supabaseAdmin
            .from('withdrawals')
            .select('*')
            .in('lot_id', lotIds)
            .order('withdrawal_date', { ascending: true });
        if (wRes.error) {
            throw new Error(`Falha ao carregar resgates: ${wRes.error.message}`);
        }
        allWithdrawals = (wRes.data || []) as Withdrawal[];
    }

    const banksMap = new Map<string, Bank>(banks.map((b) => [b.id, b]));
    const productsMap = new Map<string, Product>(
        products.map((p) => [p.id, { ...p, bank: banksMap.get(p.bank_id) }])
    );
    const taxesMap = new Map<string, TaxRulesConfig>(taxes.map((t) => [t.id, t]));
    const versionsMap = new Map<string, ProductRuleVersion>(
        versions.map((v) => [
            v.id,
            {
                ...v,
                product: productsMap.get(v.product_id),
                tax_rules_config: taxesMap.get(v.tax_rule_id),
            },
        ])
    );

    const customHolidays = (holidaysRes.data || []).map((h: { holiday_date: string }) => h.holiday_date);
    const calendarEngine = new CalendarEngine(customHolidays);

    const historicalRates = new Map<string, number>();
    const historicalDailyFactors = new Map<string, number>();
    for (const r of ratesRes.data || []) {
        if (r.reference_date && r.annual_rate) {
            const key = String(r.reference_date).slice(0, 10);
            historicalRates.set(key, Number(r.annual_rate));
            if (r.daily_factor && Number(r.daily_factor) > 1) {
                historicalDailyFactors.set(key, Number(r.daily_factor));
            }
        }
    }

    // Auto-sincroniza série histórica oficial do BCB SGS 12 se faltarem dias úteis desde o aporte mais antigo
    // (inclusive lacunas recentes pós-backfill inicial para garantir daily_factor exato do BCB).
    const earliestDeposit = allLots.reduce<string | null>((min, l) => {
        const d = String(l.deposit_date || '').slice(0, 10);
        if (!d || d > targetDate) return min;
        return !min || d < min ? d : min;
    }, null);

    // Injeta primeiro o daily_factor oficial mais recente do BCB (evita deriva de arredondamento da taxa anualizada)
    if (cdiInfo.source === 'BCB_SGS_12') {
        historicalRates.set(cdiInfo.date, cdiInfo.rate);
        if (cdiInfo.dailyFactor && cdiInfo.dailyFactor > 1) {
            historicalDailyFactors.set(cdiInfo.date, cdiInfo.dailyFactor);
        }
    } else if (!historicalRates.has(cdiInfo.date)) {
        historicalRates.set(cdiInfo.date, cdiInfo.rate);
        if (cdiInfo.dailyFactor && cdiInfo.dailyFactor > 1) {
            historicalDailyFactors.set(cdiInfo.date, cdiInfo.dailyFactor);
        }
    }

    if (earliestDeposit) {
        const expectedBizDays = calendarEngine.getBusinessDaysList(earliestDeposit, targetDate);
        const missingBizDays: string[] = [];
        for (const bd of expectedBizDays) {
            if (!historicalDailyFactors.has(bd)) missingBizDays.push(bd);
        }
        const coverageRatio =
            expectedBizDays.length > 0
                ? (expectedBizDays.length - missingBizDays.length) / expectedBizDays.length
                : 1;
        const needsBackfill =
            (expectedBizDays.length >= 2 && coverageRatio < 0.85) || missingBizDays.length > 0;
        const syncFrom = coverageRatio < 0.85 ? earliestDeposit : missingBizDays[0] || earliestDeposit;
        const rangeKey = `${syncFrom}|${targetDate}`;
        const lastSyncAt = autoSyncedRangeCache.get(rangeKey) || 0;

        if (needsBackfill && Date.now() - lastSyncAt > AUTO_SYNC_COOLDOWN_MS) {
            autoSyncedRangeCache.set(rangeKey, Date.now());
            try {
                const fiveYearsAgo = addDaysYmd(targetDate, -1825);
                const syncStart = syncFrom < fiveYearsAgo ? fiveYearsAgo : syncFrom;
                const series = await IndexerEngine.fetchHistoricalCdiSeriesFromBCB(syncStart, targetDate);
                if (series.length > 0) {
                    const upsertRows = series.map((item) => {
                        historicalRates.set(item.reference_date, item.annual_rate);
                        historicalDailyFactors.set(item.reference_date, item.daily_factor);
                        return {
                            reference_date: item.reference_date,
                            indexer_code: 'CDI',
                            annual_rate: item.annual_rate,
                            daily_factor: item.daily_factor,
                        };
                    });
                    // Persiste no banco para acelerar todas as consultas seguintes
                    await supabaseAdmin
                        .from('daily_rates')
                        .upsert(upsertRows, { onConflict: 'reference_date,indexer_code' });
                }
            } catch (syncErr) {
                console.warn('Auto-sync BCB CDI fallback:', syncErr);
            }
        }
    }

    const sortedRateKeys = Array.from(historicalRates.keys()).sort();

    // Data de referência do último dia do mês anterior (para rendimento real do mês atual)
    const monthStartDate = `${targetDate.slice(0, 7)}-01`;
    const prevMonthEndDate = addDaysYmd(monthStartDate, -1);

    // Mapa de resgates por lote
    const withdrawnUpToTargetMap = new Map<string, number>();
    const withdrawnUpToPrevMonthMap = new Map<string, number>();
    const totalWithdrawnAllTimeMap = new Map<string, number>();

    for (const w of allWithdrawals) {
        const amt = Number(w.principal_withdrawn) || 0;
        const wDate = String(w.withdrawal_date).slice(0, 10);
        totalWithdrawnAllTimeMap.set(w.lot_id, (totalWithdrawnAllTimeMap.get(w.lot_id) || 0) + amt);
        if (wDate <= targetDate) {
            withdrawnUpToTargetMap.set(w.lot_id, (withdrawnUpToTargetMap.get(w.lot_id) || 0) + amt);
        }
        if (wDate <= prevMonthEndDate) {
            withdrawnUpToPrevMonthMap.set(w.lot_id, (withdrawnUpToPrevMonthMap.get(w.lot_id) || 0) + amt);
        }
    }

    // Controle de teto de faixa isolado por (user_id, product_id)
    const remainingCapByUserProduct = new Map<string, number>();
    const remainingCapPrevMonth = new Map<string, number>();

    const bankSummaryMap = new Map<string, CapitalBankSummary>();
    for (const b of banks) {
        if (!b.active) continue;
        bankSummaryMap.set(b.id, {
            id: b.id,
            name: b.name,
            brand_color: b.brand_color,
            principal: 0,
            gross_balance: 0,
            net_balance: 0,
            daily_yield_net: 0,
            lot_count: 0,
        });
    }

    const evaluatedLots: CapitalLotSummary[] = [];
    let totalPrincipal = 0;
    let totalGrossBalance = 0;
    let totalNetBalance = 0;
    let totalDailyYieldNet = 0;
    let totalAccumulatedYieldNet = 0;
    let totalMonthlyYieldNet = 0;
    let totalIofProvisioned = 0;
    let totalIrProvisioned = 0;
    let weightedCdiNumerator = 0;

    for (const lot of allLots) {
        const depositDate = String(lot.deposit_date).slice(0, 10);
        if (depositDate > targetDate) continue;

        const version = versionsMap.get(lot.product_rule_version_id);
        if (!version) continue;
        if (version.product?.bank && version.product.bank.active === false) continue;

        const initialPrincipal = Number(lot.initial_principal) || 0;
        const withdrawnUpToTarget = withdrawnUpToTargetMap.get(lot.id) || 0;
        const withdrawnAllTime = totalWithdrawnAllTimeMap.get(lot.id) || 0;
        const closedAt = lot.closed_at ? String(lot.closed_at).slice(0, 10) : null;

        let effectivePrincipal: number;
        if (lot.status === 'CLOSED') {
            // Checa CLOSED/closed_at ANTES de withdrawnAllTime para nunca duplicar saldo ao consolidar lote que teve resgate parcial!
            effectivePrincipal =
                closedAt && targetDate < closedAt
                    ? Math.max(0, RoundingEngine.round(initialPrincipal - withdrawnUpToTarget, 2))
                    : 0;
        } else if (withdrawnAllTime > 0) {
            effectivePrincipal = Math.max(0, RoundingEngine.round(initialPrincipal - withdrawnUpToTarget, 2));
        } else {
            effectivePrincipal = Math.max(0, Number(lot.current_balance ?? initialPrincipal));
        }

        if (effectivePrincipal < 0.01) continue;

        const capKey = `${lot.user_id || 'anon'}:${version.product_id}`;
        let allocatedTierCap: number | null = null;
        if (version.tier_cap_limit && Number(version.tier_cap_limit) > 0) {
            if (!remainingCapByUserProduct.has(capKey)) {
                remainingCapByUserProduct.set(capKey, Number(version.tier_cap_limit));
            }
            const available = remainingCapByUserProduct.get(capKey) || 0;
            const consumed = Math.min(effectivePrincipal, available);
            allocatedTierCap = consumed;
            remainingCapByUserProduct.set(capKey, Math.max(0, available - consumed));
        }

        const state = RuleEngine.evaluateLot(
            lot,
            version,
            targetDate,
            cdiInfo.rate,
            calendarEngine,
            {
                effectivePrincipal,
                allocatedTierCap,
                historicalRates,
                historicalDailyFactors,
                sortedRateKeys,
            }
        );

        // Rendimento líquido real gerado NESTE MÊS (evita confundir com acumulado de meses anteriores)
        let lotMonthlyYieldNet = state.totalNetYield;
        if (depositDate <= prevMonthEndDate) {
            let prevCap: number | null = null;
            if (version.tier_cap_limit && Number(version.tier_cap_limit) > 0) {
                if (!remainingCapPrevMonth.has(capKey)) {
                    remainingCapPrevMonth.set(capKey, Number(version.tier_cap_limit));
                }
                const availPrev = remainingCapPrevMonth.get(capKey) || 0;
                prevCap = Math.min(effectivePrincipal, availPrev);
                remainingCapPrevMonth.set(capKey, Math.max(0, availPrev - prevCap));
            }
            const prevMonthState = RuleEngine.evaluateLot(
                lot,
                version,
                prevMonthEndDate,
                cdiInfo.rate,
                calendarEngine,
                {
                    effectivePrincipal,
                    allocatedTierCap: prevCap,
                    historicalRates,
                    historicalDailyFactors,
                    sortedRateKeys,
                }
            );
            lotMonthlyYieldNet = RoundingEngine.round(
                Math.max(0, state.totalNetYield - prevMonthState.totalNetYield),
                2
            );
        }

        // CDI efetivo ponderado do lote (considerando faixa primária + excedente)
        const primaryPct = Number(version.indexer_percentage) || 100;
        const excessPct =
            version.tier_secondary_percentage !== null && version.tier_secondary_percentage !== undefined
                ? Number(version.tier_secondary_percentage)
                : 100;
        const effectiveLotCdiPct =
            allocatedTierCap !== null && effectivePrincipal > allocatedTierCap
                ? (allocatedTierCap * primaryPct + (effectivePrincipal - allocatedTierCap) * excessPct) / effectivePrincipal
                : primaryPct;
        weightedCdiNumerator += effectivePrincipal * effectiveLotCdiPct;

        const product = version.product;
        const bank = product?.bank;
        const bankId = bank?.id || 'unknown';
        const bankName = bank?.name || 'Instituição';
        const bankColor = bank?.brand_color || '#6366F1';
        const taxRegime = TaxEngine.resolveTaxRegime(version.tax_rules_config);
        const iofExempt = taxRegime === 'NO_IOF' || taxRegime === 'EXEMPT' || state.calendarDays >= 30;
        const daysUntilIofFree = iofExempt ? 0 : Math.max(0, 30 - state.calendarDays);
        const irDrop = TaxEngine.getNextIrBracketInfo(state.calendarDays, version.tax_rules_config);
        const maturityDays =
            product?.maturity_days !== null &&
            product?.maturity_days !== undefined &&
            Number(product.maturity_days) > 0
                ? Math.floor(Number(product.maturity_days))
                : null;
        let maturityDate = maturityDays ? addDaysYmd(depositDate, maturityDays) : null;
        if (maturityDate) {
            // Padrão B3/Nubank RDB: se o vencimento cair em sábado/domingo/feriado, liquida no próximo dia útil
            let guard = 0;
            while (!calendarEngine.isBusinessDay(maturityDate) && guard < 10) {
                maturityDate = addDaysYmd(maturityDate, 1);
                guard += 1;
            }
        }
        const daysUntilMaturity = maturityDate ? diffCalendarDays(targetDate, maturityDate) : null;

        evaluatedLots.push({
            lot_id: lot.id,
            bank_id: bankId,
            bank_name: bankName,
            bank_color: bankColor,
            product_id: version.product_id,
            product_name: product?.name || 'Renda Fixa',
            product_rule_version_id: lot.product_rule_version_id,
            cdi_multiplier_pct: primaryPct,
            tier_cap_limit: version.tier_cap_limit ? Number(version.tier_cap_limit) : null,
            excess_cdi_multiplier_pct:
                version.tier_secondary_percentage !== null && version.tier_secondary_percentage !== undefined
                    ? Number(version.tier_secondary_percentage)
                    : null,
            tax_regime: taxRegime,
            deposit_date: depositDate,
            initial_principal: initialPrincipal,
            effective_principal: effectivePrincipal,
            current_balance: effectivePrincipal,
            status: lot.status,
            notes: lot.notes || null,
            calendar_days: state.calendarDays,
            business_days: state.businessDays,
            gross_balance: state.grossBalance,
            total_gross_yield: state.totalGrossYield,
            iof_rate_pct: state.iofRatePercent,
            iof_amount: state.iofAmount,
            ir_rate_pct: state.irRatePercent,
            ir_amount: state.irAmount,
            net_balance: state.netBalance,
            total_net_yield: state.totalNetYield,
            daily_yield_gross: state.dailyYieldGross,
            daily_yield_net: state.dailyYieldNet,
            iof_exempt: iofExempt,
            days_until_iof_free: daysUntilIofFree,
            next_ir_rate_pct: irDrop.nextRatePct,
            days_until_next_ir_drop: irDrop.daysUntilDrop,
            tax_step_drop_gain: state.taxStepDropGain,
            maturity_days: maturityDays,
            maturity_date: maturityDate,
            days_until_maturity: daysUntilMaturity,
        });

        totalPrincipal += effectivePrincipal;
        totalGrossBalance += state.grossBalance;
        totalNetBalance += state.netBalance;
        totalDailyYieldNet += state.dailyYieldNet;
        totalAccumulatedYieldNet += state.totalNetYield;
        totalMonthlyYieldNet += lotMonthlyYieldNet;
        totalIofProvisioned += state.iofAmount;
        totalIrProvisioned += state.irAmount;

        if (!bankSummaryMap.has(bankId)) {
            bankSummaryMap.set(bankId, {
                id: bankId,
                name: bankName,
                brand_color: bankColor,
                principal: 0,
                gross_balance: 0,
                net_balance: 0,
                daily_yield_net: 0,
                lot_count: 0,
            });
        }
        const bAgg = bankSummaryMap.get(bankId)!;
        bAgg.principal = RoundingEngine.round(bAgg.principal + effectivePrincipal, 2);
        bAgg.gross_balance = RoundingEngine.round(bAgg.gross_balance + state.grossBalance, 2);
        bAgg.net_balance = RoundingEngine.round(bAgg.net_balance + state.netBalance, 2);
        bAgg.daily_yield_net = RoundingEngine.round(bAgg.daily_yield_net + state.dailyYieldNet, 2);
        bAgg.lot_count += 1;
    }

    // Soma ao Rendimento no Mês (Líq.) APENAS o delta líquido gerado DENTRO do mês nos resgates/reaplicações de bancos ativos
    // (evita inflar o rendimento do mês com lucro acumulado de meses/anos anteriores em resgates antigos ou rollover RDB!)
    const lotById = new Map<string, InvestmentLot>(allLots.map((l) => [l.id, l]));
    for (const w of allWithdrawals) {
        const wDate = String(w.withdrawal_date).slice(0, 10);
        if (wDate < monthStartDate || wDate > targetDate) continue;
        const parentLot = lotById.get(w.lot_id);
        if (!parentLot) continue;
        const parentVer = versionsMap.get(parentLot.product_rule_version_id);
        if (!parentVer || (parentVer.product?.bank && parentVer.product.bank.active === false)) continue;

        const realizedNetTotal = Math.max(
            0,
            (Number(w.gross_yield_realized) || 0) - (Number(w.iof_paid) || 0) - (Number(w.ir_paid) || 0)
        );
        const parentDepositDate = String(parentLot.deposit_date).slice(0, 10);
        if (parentDepositDate <= prevMonthEndDate && Number(w.principal_withdrawn) > 0) {
            const prevSliceState = RuleEngine.evaluateLot(
                parentLot,
                parentVer,
                prevMonthEndDate,
                cdiInfo.rate,
                calendarEngine,
                {
                    effectivePrincipal: Number(w.principal_withdrawn),
                    historicalRates,
                    historicalDailyFactors,
                    sortedRateKeys,
                }
            );
            totalMonthlyYieldNet += Math.max(0, RoundingEngine.round(realizedNetTotal - prevSliceState.totalNetYield, 2));
        } else {
            totalMonthlyYieldNet += realizedNetTotal;
        }
    }

    // Resolve a taxa CDI vigente NA DATA ALVO (para Máquina do Tempo exibir o CDI real da data consultada)
    let cdiRateAtTarget = cdiInfo.rate;
    if (sortedRateKeys.length > 0) {
        let matchKey: string | null = null;
        for (const k of sortedRateKeys) {
            if (k <= targetDate) matchKey = k;
            else break;
        }
        if (matchKey && historicalRates.has(matchKey)) {
            cdiRateAtTarget = historicalRates.get(matchKey)!;
        }
    }

    const summary: CapitalSummarySnapshot = {
        reference_date: targetDate,
        cdi_annual_rate: cdiRateAtTarget,
        cdi_source: cdiInfo.source,
        total_principal: RoundingEngine.round(totalPrincipal, 2),
        total_gross_balance: RoundingEngine.round(totalGrossBalance, 2),
        total_net_balance: RoundingEngine.round(totalNetBalance, 2),
        total_daily_yield_net: RoundingEngine.round(totalDailyYieldNet, 2),
        total_accumulated_yield_net: RoundingEngine.round(totalAccumulatedYieldNet, 2),
        total_monthly_yield_net: RoundingEngine.round(totalMonthlyYieldNet, 2),
        total_iof_provisioned: RoundingEngine.round(totalIofProvisioned, 2),
        total_ir_provisioned: RoundingEngine.round(totalIrProvisioned, 2),
        weighted_cdi_pct: totalPrincipal > 0 ? RoundingEngine.round(weightedCdiNumerator / totalPrincipal, 1) : 100,
        banks: Array.from(bankSummaryMap.values()),
        lots: evaluatedLots,
    };

    return {
        targetDate,
        cdiAnnualRate: cdiInfo.rate,
        cdiSource: cdiInfo.source,
        calendarEngine,
        historicalRates,
        summary,
        rawLots: allLots,
        withdrawals: allWithdrawals,
        versionsMap,
    };
}

/**
 * Ordena lotes elegíveis conforme estratégia de resgate:
 *  - FIFO: mais antigos primeiro (padrão bancário)
 *  - MIN_TAX: menor carga tributária efetiva primeiro (isento LCI/LCA -> sem IOF -> menor IR -> menor imposto/R$ resgatado)
 */
export function sortLotsForWithdrawal(
    lots: CapitalLotSummary[],
    strategy: 'FIFO' | 'MIN_TAX' = 'FIFO'
): CapitalLotSummary[] {
    const copy = [...lots];
    if (strategy === 'MIN_TAX') {
        return copy.sort((a, b) => {
            const taxRatioA = a.net_balance > 0 ? (a.iof_amount + a.ir_amount) / a.net_balance : 0;
            const taxRatioB = b.net_balance > 0 ? (b.iof_amount + b.ir_amount) / b.net_balance : 0;
            if (Math.abs(taxRatioA - taxRatioB) > 1e-6) return taxRatioA - taxRatioB;
            return a.deposit_date.localeCompare(b.deposit_date);
        });
    }
    return copy.sort((a, b) => a.deposit_date.localeCompare(b.deposit_date));
}

export interface RolloverLotResult {
    closed_lot_id: string;
    new_lot: InvestmentLot;
    rollover_date: string;
    ir_paid: number;
    iof_paid: number;
    reinvested_net: number;
}

/**
 * Liquida e reaplica atomicamente um lote RDB/CDB no vencimento:
 *  - Usa trava condicional `.neq('status', 'CLOSED')` para evitar duplicidade em execuções concorrentes.
 *  - Registra IR/IOF realizados em `withdrawals`, encerra o lote antigo e abre o novo lote com o valor líquido.
 *  - Rollback completo se qualquer etapa falhar.
 */
export async function rolloverMaturedLot(params: {
    lotId: string;
    userId?: string | null;
    rolloverDate?: string | null;
    preloadedCdi?: { rate: number; dailyFactor?: number; date: string; source: string };
    auto?: boolean;
}): Promise<RolloverLotResult> {
    const todayStr = getTodayBRT();
    const initialCtx = await evaluateCapitalPortfolio({
        userId: params.userId ?? null,
        targetDate: todayStr,
        preloadedCdi: params.preloadedCdi,
    });

    const baseLot = initialCtx.summary.lots.find((l) => l.lot_id === params.lotId);
    const rawLot = initialCtx.rawLots.find((l) => l.id === params.lotId);

    if (!baseLot || !rawLot || baseLot.net_balance <= 0 || rawLot.status === 'CLOSED') {
        throw new Error('Lote ativo não encontrado ou já encerrado.');
    }

    const reqDate = params.rolloverDate ? String(params.rolloverDate).slice(0, 10) : null;
    const defaultDate =
        baseLot.maturity_date && baseLot.maturity_date <= todayStr ? baseLot.maturity_date : todayStr;
    const rolloverDate = reqDate && isValidYmd(reqDate) ? reqDate : defaultDate;

    if (rolloverDate > todayStr) {
        throw new Error('A data de reaplicação não pode ser futura.');
    }
    if (rolloverDate < baseLot.deposit_date) {
        throw new Error('A data de reaplicação não pode ser anterior ao aporte.');
    }

    const evalCtx =
        rolloverDate === todayStr
            ? initialCtx
            : await evaluateCapitalPortfolio({
                  userId: params.userId ?? null,
                  targetDate: rolloverDate,
                  preloadedCdi: params.preloadedCdi,
              });

    const evaluated = evalCtx.summary.lots.find((l) => l.lot_id === params.lotId);
    if (!evaluated || evaluated.net_balance <= 0) {
        throw new Error('Saldo indisponível na data de reaplicação.');
    }

    const netReinvest = RoundingEngine.round(evaluated.net_balance, 2);

    // 1. Trava atômica: marca o lote como CLOSED somente se ainda não estiver CLOSED (idempotente!)
    const { data: closedRows, error: closeErr } = await supabaseAdmin
        .from('investment_lots')
        .update({
            current_balance: 0,
            status: 'CLOSED',
            closed_at: rolloverDate,
        })
        .eq('id', params.lotId)
        .neq('status', 'CLOSED')
        .select('id');

    if (closeErr) throw closeErr;
    if (!closedRows || closedRows.length === 0) {
        throw new Error('Lote já foi reaplicado anteriormente.');
    }

    // 2. Registra liquidação do ciclo encerrado em withdrawals
    const { data: insertedW, error: wErr } = await supabaseAdmin
        .from('withdrawals')
        .insert({
            lot_id: params.lotId,
            withdrawal_date: rolloverDate,
            amount_requested: netReinvest,
            principal_withdrawn: evaluated.effective_principal,
            gross_yield_realized: evaluated.total_gross_yield,
            iof_paid: evaluated.iof_amount,
            ir_paid: evaluated.ir_amount,
            net_received: netReinvest,
        })
        .select('id')
        .single();

    if (wErr || !insertedW?.id) {
        await supabaseAdmin
            .from('investment_lots')
            .update({
                current_balance: rawLot.current_balance,
                status: rawLot.status,
                closed_at: rawLot.closed_at ?? null,
            })
            .eq('id', params.lotId);
        throw wErr || new Error('Falha ao registrar liquidação do lote vencido.');
    }

    // 3. Cria novo lote reaplicado com o saldo líquido (recomeça novo ciclo RDB)
    const notePrefix = params.auto ? 'Reaplicação automática no vencimento' : 'Reaplicação de vencimento';
    const { data: newLot, error: newLotErr } = await supabaseAdmin
        .from('investment_lots')
        .insert({
            user_id: rawLot.user_id,
            product_rule_version_id: rawLot.product_rule_version_id,
            deposit_date: rolloverDate,
            initial_principal: netReinvest,
            current_balance: netReinvest,
            status: 'ACTIVE',
            notes: `${notePrefix} (lote anterior de ${formatDateBR(baseLot.deposit_date)} · IR pago R$ ${evaluated.ir_amount.toFixed(2).replace('.', ',')})`,
        })
        .select()
        .single();

    if (newLotErr || !newLot) {
        await supabaseAdmin
            .from('investment_lots')
            .update({
                current_balance: rawLot.current_balance,
                status: rawLot.status,
                closed_at: rawLot.closed_at ?? null,
            })
            .eq('id', params.lotId);
        await supabaseAdmin.from('withdrawals').delete().eq('id', insertedW.id);
        throw newLotErr || new Error('Falha ao criar novo lote reaplicado.');
    }

    return {
        closed_lot_id: params.lotId,
        new_lot: newLot as InvestmentLot,
        rollover_date: rolloverDate,
        ir_paid: evaluated.ir_amount,
        iof_paid: evaluated.iof_amount,
        reinvested_net: netReinvest,
    };
}
