import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { CalendarEngine } from '@/engine/calendarEngine';
import { IndexerEngine } from '@/engine/indexerEngine';
import { RuleEngine } from '@/engine/ruleEngine';
import { TaxEngine } from '@/engine/taxEngine';
import { RoundingEngine } from '@/engine/roundingEngine';
import { getTodayBRT } from '@/utils/dateBrt';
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
 * Resolve o CDI atual tentando BCB SGS 12 e fazendo fallback para a última taxa válida em daily_rates.
 */
export async function resolveCurrentCdi(): Promise<{ rate: number; date: string; source: string }> {
    const bcb = await IndexerEngine.fetchLatestCdiFromBCB();
    if (bcb) return bcb;

    const { data: latestDb } = await supabaseAdmin
        .from('daily_rates')
        .select('annual_rate, reference_date')
        .eq('indexer_code', 'CDI')
        .order('reference_date', { ascending: false })
        .limit(1)
        .maybeSingle();

    if (latestDb?.annual_rate) {
        return {
            rate: Number(latestDb.annual_rate),
            date: String(latestDb.reference_date),
            source: 'DB_CACHE',
        };
    }

    return {
        rate: 14.15,
        date: getTodayBRT(),
        source: 'FALLBACK_DEFAULT',
    };
}

/**
 * Filtra registros pertencentes ao userId autenticado (incluindo registros legados com UUID zerado para
 * evitar sumiço de aportes antigos em app pessoal antes de eventual backfill).
 */
export function buildUserScopeOr(userId: string): string {
    return `user_id.eq.${userId},user_id.eq.${LEGACY_ZERO_UUID}`;
}

/**
 * Avalia toda a carteira de Capital em uma data de referência (hoje ou Time Machine),
 * reconstruindo resgates parciais, alocando teto de faixa (tier_cap_limit) no nível do produto
 * e compondo com a série histórica de CDI.
 */
export async function evaluateCapitalPortfolio(params: {
    userId?: string | null;
    targetDate?: string;
    includeClosedInRaw?: boolean;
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
        withdrawalsRes,
    ] = await Promise.all([
        resolveCurrentCdi(),
        supabaseAdmin.from('banks').select('*').eq('active', true).order('name'),
        supabaseAdmin.from('products').select('*').eq('active', true),
        supabaseAdmin.from('product_rule_versions').select('*'),
        supabaseAdmin.from('tax_rules_config').select('*'),
        supabaseAdmin.from('holidays').select('holiday_date'),
        supabaseAdmin
            .from('daily_rates')
            .select('reference_date, annual_rate')
            .eq('indexer_code', 'CDI')
            .order('reference_date', { ascending: true }),
        params.userId
            ? supabaseAdmin
                .from('investment_lots')
                .select('*')
                .or(buildUserScopeOr(params.userId))
                .order('deposit_date', { ascending: true })
            : supabaseAdmin
                .from('investment_lots')
                .select('*')
                .order('deposit_date', { ascending: true }),
        supabaseAdmin
            .from('withdrawals')
            .select('*')
            .order('withdrawal_date', { ascending: true }),
    ]);

    const banks = (banksRes.data || []) as Bank[];
    const products = (productsRes.data || []) as Product[];
    const versions = (versionsRes.data || []) as ProductRuleVersion[];
    const taxes = (taxRes.data || []) as TaxRulesConfig[];
    const allLots = (lotsRes.data || []) as InvestmentLot[];
    const allWithdrawals = (withdrawalsRes.data || []) as Withdrawal[];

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
    for (const r of ratesRes.data || []) {
        if (r.reference_date && r.annual_rate) {
            historicalRates.set(String(r.reference_date).slice(0, 10), Number(r.annual_rate));
        }
    }
    if (!historicalRates.has(cdiInfo.date)) {
        historicalRates.set(cdiInfo.date, cdiInfo.rate);
    }

    // Mapa de resgates por lote ocorridos até targetDate (inclusive)
    const withdrawnByLot = new Map<string, number>();
    const totalWithdrawnByLotAllTime = new Map<string, number>();
    for (const w of allWithdrawals) {
        const amt = Number(w.principal_withdrawn) || 0;
        totalWithdrawnByLotAllTime.set(w.lot_id, (totalWithdrawnByLotAllTime.get(w.lot_id) || 0) + amt);
        if (String(w.withdrawal_date).slice(0, 10) <= targetDate) {
            withdrawnByLot.set(w.lot_id, (withdrawnByLot.get(w.lot_id) || 0) + amt);
        }
    }

    // Controle de teto de faixa (tier_cap_limit) no nível do PRODUTO (alocado por ordem FIFO)
    const remainingCapByProduct = new Map<string, number>();

    const bankSummaryMap = new Map<string, CapitalBankSummary>();
    for (const b of banks) {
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
    let totalIofProvisioned = 0;
    let totalIrProvisioned = 0;

    // Filtrar e avaliar lotes existentes na targetDate
    for (const lot of allLots) {
        const depositDate = String(lot.deposit_date).slice(0, 10);
        if (depositDate > targetDate) continue;

        const version = versionsMap.get(lot.product_rule_version_id);
        if (!version) continue;

        const initialPrincipal = Number(lot.initial_principal) || 0;
        const withdrawnUpToTarget = withdrawnByLot.get(lot.id) || 0;
        const withdrawnAllTime = totalWithdrawnByLotAllTime.get(lot.id) || 0;

        // Reconstrução do principal efetivo na data alvo:
        // Se existem registros de withdrawals, usa initial_principal - withdrawnUpToTarget.
        // Caso o lote tenha sido fechado sem registro em withdrawals (ex: consolidação legada), respeita status CLOSED quando targetDate >= hoje.
        let effectivePrincipal: number;
        if (withdrawnAllTime > 0) {
            effectivePrincipal = Math.max(0, RoundingEngine.round(initialPrincipal - withdrawnUpToTarget, 2));
        } else if (lot.status === 'CLOSED') {
            effectivePrincipal = 0;
        } else {
            effectivePrincipal = Math.max(0, Number(lot.current_balance ?? initialPrincipal));
        }

        if (effectivePrincipal < 0.01) continue;

        // Alocação de teto por produto
        let allocatedTierCap: number | null = null;
        if (version.tier_cap_limit && Number(version.tier_cap_limit) > 0) {
            const productId = version.product_id;
            if (!remainingCapByProduct.has(productId)) {
                remainingCapByProduct.set(productId, Number(version.tier_cap_limit));
            }
            const available = remainingCapByProduct.get(productId) || 0;
            const consumed = Math.min(effectivePrincipal, available);
            allocatedTierCap = consumed;
            remainingCapByProduct.set(productId, Math.max(0, available - consumed));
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
            }
        );

        const product = version.product;
        const bank = product?.bank;
        const bankId = bank?.id || 'unknown';
        const bankName = bank?.name || 'Instituição';
        const bankColor = bank?.brand_color || '#6366F1';
        const taxRegime = TaxEngine.resolveTaxRegime(version.tax_rules_config);
        const iofExempt = taxRegime === 'NO_IOF' || taxRegime === 'EXEMPT' || state.calendarDays >= 30;
        const daysUntilIofFree = iofExempt ? 0 : Math.max(0, 30 - state.calendarDays);

        evaluatedLots.push({
            lot_id: lot.id,
            bank_id: bankId,
            bank_name: bankName,
            bank_color: bankColor,
            product_id: version.product_id,
            product_name: product?.name || 'Renda Fixa',
            product_rule_version_id: lot.product_rule_version_id,
            cdi_multiplier_pct: Number(version.indexer_percentage) || 100,
            tier_cap_limit: version.tier_cap_limit ? Number(version.tier_cap_limit) : null,
            excess_cdi_multiplier_pct: version.tier_secondary_percentage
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
        });

        totalPrincipal += effectivePrincipal;
        totalGrossBalance += state.grossBalance;
        totalNetBalance += state.netBalance;
        totalDailyYieldNet += state.dailyYieldNet;
        totalAccumulatedYieldNet += state.totalNetYield;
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

    const summary: CapitalSummarySnapshot = {
        reference_date: targetDate,
        cdi_annual_rate: cdiInfo.rate,
        cdi_source: cdiInfo.source,
        total_principal: RoundingEngine.round(totalPrincipal, 2),
        total_gross_balance: RoundingEngine.round(totalGrossBalance, 2),
        total_net_balance: RoundingEngine.round(totalNetBalance, 2),
        total_daily_yield_net: RoundingEngine.round(totalDailyYieldNet, 2),
        total_accumulated_yield_net: RoundingEngine.round(totalAccumulatedYieldNet, 2),
        // Mantido por compatibilidade com contratos existentes (ex: n8n)
        total_monthly_yield_net: RoundingEngine.round(totalAccumulatedYieldNet, 2),
        total_iof_provisioned: RoundingEngine.round(totalIofProvisioned, 2),
        total_ir_provisioned: RoundingEngine.round(totalIrProvisioned, 2),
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
