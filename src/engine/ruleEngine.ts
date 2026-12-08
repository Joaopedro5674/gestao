import { InvestmentLot, CalculatedLotState, ProductRuleVersion } from "./types";
import { CalendarEngine } from "./calendarEngine";
import { IndexerEngine } from "./indexerEngine";
import { TaxEngine } from "./taxEngine";
import { RoundingEngine } from "./roundingEngine";

export interface EvaluateLotOptions {
    /** Principal efetivo na data alvo (descontando resgates parciais até targetDateStr). */
    effectivePrincipal?: number;
    /** Limite de faixa (tier_cap_limit) disponível para ESTE lote após alocação no nível do produto/conta. */
    allocatedTierCap?: number | null;
    /** Série histórica de CDI por data ('YYYY-MM-DD' -> taxa anual %). */
    historicalRates?: Map<string, number>;
    /** Fatores diários oficiais BCB SGS 12 por data ('YYYY-MM-DD' -> 1 + dailyPct/100). */
    historicalDailyFactors?: Map<string, number>;
    /** Chaves já ordenadas de historicalRates para composição em O(N+M). */
    sortedRateKeys?: string[];
}

/**
 * Orquestrador Core Banking para avaliação de posição de lote de investimento (v2.5).
 * Corrige P0: comparação normalizada YYYY-MM-DD (depósito no mesmo dia nunca zera),
 * tier_secondary_percentage = 0, identidade exata gross - iof - ir = net, e CALENDAR_365 histórico.
 */
export class RuleEngine {
    public static evaluateLot(
        lot: InvestmentLot,
        ruleVersion: ProductRuleVersion,
        targetDateStr: string,
        annualCdiRate: number,
        calendarEngine: CalendarEngine,
        options?: EvaluateLotOptions
    ): CalculatedLotState {
        const roundingMode = ruleVersion.rounding_mode || 'HALF_EVEN';
        const convention = ruleVersion.day_count_convention || 'BUSINESS_252';

        const depositDate = String(lot.deposit_date || '').slice(0, 10);
        const target = String(targetDateStr || '').slice(0, 10);

        const rawPrincipal =
            options?.effectivePrincipal !== undefined
                ? options.effectivePrincipal
                : lot.current_balance !== undefined && lot.current_balance !== null
                    ? Number(lot.current_balance)
                    : Number(lot.initial_principal);

        const principal = Math.max(0, rawPrincipal);

        if (!depositDate || target < depositDate || principal <= 0) {
            return {
                lot,
                calendarDays: 0,
                businessDays: 0,
                grossBalance: 0,
                totalGrossYield: 0,
                iofAmount: 0,
                iofRatePercent: 0,
                irAmount: 0,
                irRatePercent: 0,
                netBalance: 0,
                totalNetYield: 0,
                dailyYieldGross: 0,
                dailyYieldNet: 0,
                taxStepDropGain: 0,
            };
        }

        const calendarDays = calendarEngine.getCalendarDays(depositDate, target);
        const businessDaysList = calendarEngine.getBusinessDaysList(depositDate, target);
        const calendarDaysList =
            convention === 'CALENDAR_365' ? calendarEngine.getCalendarDaysList(depositDate, target) : [];
        const businessDays = businessDaysList.length;

        const multiplier = Number(ruleVersion.indexer_percentage) || 100;
        const secondaryMultiplier =
            ruleVersion.tier_secondary_percentage !== null &&
            ruleVersion.tier_secondary_percentage !== undefined
                ? Number(ruleVersion.tier_secondary_percentage)
                : 100;

        const tierCap =
            options?.allocatedTierCap !== undefined
                ? options.allocatedTierCap
                : ruleVersion.tier_cap_limit !== null && ruleVersion.tier_cap_limit !== undefined
                    ? Number(ruleVersion.tier_cap_limit)
                    : null;

        const computeGrossForDates = (datesList: string[]): number => {
            if (tierCap !== null && tierCap >= 0 && principal > tierCap) {
                const p1 = tierCap;
                const p2 = principal - tierCap;
                const g1 = IndexerEngine.compoundByDateSeries(
                    p1,
                    datesList,
                    multiplier,
                    annualCdiRate,
                    options?.historicalRates,
                    convention,
                    options?.sortedRateKeys,
                    options?.historicalDailyFactors
                );
                const g2 = IndexerEngine.compoundByDateSeries(
                    p2,
                    datesList,
                    secondaryMultiplier,
                    annualCdiRate,
                    options?.historicalRates,
                    convention,
                    options?.sortedRateKeys,
                    options?.historicalDailyFactors
                );
                return g1 + g2;
            }
            return IndexerEngine.compoundByDateSeries(
                principal,
                datesList,
                multiplier,
                annualCdiRate,
                options?.historicalRates,
                convention,
                options?.sortedRateKeys,
                options?.historicalDailyFactors
            );
        };

        const activeDates = convention === 'CALENDAR_365' ? calendarDaysList : businessDaysList;
        const grossRaw = computeGrossForDates(activeDates);
        const totalGrossYieldRaw = Math.max(0, grossRaw - principal);
        const taxes = TaxEngine.calculateTaxes(totalGrossYieldRaw, calendarDays, ruleVersion.tax_rules_config);

        const totalGrossYield = RoundingEngine.round(totalGrossYieldRaw, 2, roundingMode);
        // Padrão Receita Federal / B3 / Nubank / MP: IOF e IR na fonte são truncados em 2 casas decimais
        const iofAmount = RoundingEngine.round(taxes.iofAmount, 2, 'FLOOR');
        const irAmount = RoundingEngine.round(taxes.irAmount, 2, 'FLOOR');
        // Identidade exata: totalNetYield = totalGrossYield - iofAmount - irAmount (sem deriva de R$ 0,01)
        const totalNetYield = RoundingEngine.round(Math.max(0, totalGrossYield - iofAmount - irAmount), 2, roundingMode);
        const grossBalance = RoundingEngine.round(principal + totalGrossYield, 2, roundingMode);
        const netBalance = RoundingEngine.round(principal + totalNetYield, 2, roundingMode);

        let dailyYieldGross = 0;
        let dailyYieldNet = 0;
        let taxStepDropGain = 0;

        const accruesToday =
            convention === 'CALENDAR_365'
                ? calendarDays > 0
                : calendarEngine.isBusinessDay(target) && businessDays > 0;

        if (accruesToday) {
            const prevDateStr =
                convention === 'CALENDAR_365'
                    ? target
                    : calendarEngine.getPreviousBusinessDay(target);
            const prevCalDays =
                convention === 'CALENDAR_365'
                    ? Math.max(0, calendarDays - 1)
                    : calendarEngine.getCalendarDays(depositDate, prevDateStr);
            const prevDates = activeDates.slice(0, -1);

            const prevGrossRaw = computeGrossForDates(prevDates);
            const prevYieldRaw = Math.max(0, prevGrossRaw - principal);
            const prevTaxes = TaxEngine.calculateTaxes(prevYieldRaw, prevCalDays, ruleVersion.tax_rules_config);

            const prevGrossYieldRounded = RoundingEngine.round(prevYieldRaw, 2, roundingMode);
            const prevIofRounded = RoundingEngine.round(prevTaxes.iofAmount, 2, 'FLOOR');
            const prevIrRounded = RoundingEngine.round(prevTaxes.irAmount, 2, 'FLOOR');
            const prevNetYieldRounded = RoundingEngine.round(
                Math.max(0, prevGrossYieldRounded - prevIofRounded - prevIrRounded),
                2,
                roundingMode
            );

            dailyYieldGross = RoundingEngine.round(Math.max(0, totalGrossYield - prevGrossYieldRounded), 2, roundingMode);
            dailyYieldNet = RoundingEngine.round(Math.max(0, totalNetYield - prevNetYieldRounded), 2, roundingMode);

            // Detecta ganho extra por queda de alíquota (ex: dia 30 IOF->0% ou dia 181/361/721 IR)
            if (
                prevTaxes.iofRatePercent > taxes.iofRatePercent ||
                prevTaxes.irRatePercent > taxes.irRatePercent
            ) {
                taxStepDropGain = RoundingEngine.round(Math.max(0, dailyYieldNet - dailyYieldGross), 2, roundingMode);
            }
        }

        return {
            lot,
            calendarDays,
            businessDays,
            grossBalance,
            totalGrossYield,
            iofAmount,
            iofRatePercent: taxes.iofRatePercent,
            irAmount,
            irRatePercent: taxes.irRatePercent,
            netBalance,
            totalNetYield,
            dailyYieldGross,
            dailyYieldNet,
            taxStepDropGain,
        };
    }
}
