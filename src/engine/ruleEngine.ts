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
}

/**
 * Orquestrador Core Banking para avaliação de posição de lote de investimento.
 * Corrige: resgates parciais, rendimento em fins de semana/feriados, teto por produto e série histórica CDI.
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

        // Usa principal efetivo (respeitando resgates parciais). Fallback seguro para current_balance quando disponível.
        const rawPrincipal =
            options?.effectivePrincipal !== undefined
                ? options.effectivePrincipal
                : lot.current_balance !== undefined && lot.current_balance !== null
                    ? Number(lot.current_balance)
                    : Number(lot.initial_principal);

        const principal = Math.max(0, rawPrincipal);

        // Lote ainda não existia na data consultada (Time Machine) ou já zerado
        if (targetDateStr < lot.deposit_date || principal <= 0) {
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
            };
        }

        const calendarDays = calendarEngine.getCalendarDays(lot.deposit_date, targetDateStr);
        const businessDaysList = calendarEngine.getBusinessDaysList(lot.deposit_date, targetDateStr);
        const businessDays = businessDaysList.length;

        const multiplier = Number(ruleVersion.indexer_percentage) || 100;
        const secondaryMultiplier = Number(ruleVersion.tier_secondary_percentage) || 100;
        const tierCap =
            options?.allocatedTierCap !== undefined
                ? options.allocatedTierCap
                : ruleVersion.tier_cap_limit
                    ? Number(ruleVersion.tier_cap_limit)
                    : null;

        const computeGrossForDates = (datesList: string[], calDays: number): number => {
            if (convention === 'CALENDAR_365') {
                if (tierCap !== null && tierCap >= 0 && principal > tierCap) {
                    const p1 = tierCap;
                    const p2 = principal - tierCap;
                    const g1 = IndexerEngine.compoundPrincipal(p1, annualCdiRate, multiplier, calDays, 'CALENDAR_365');
                    const g2 = IndexerEngine.compoundPrincipal(p2, annualCdiRate, secondaryMultiplier, calDays, 'CALENDAR_365');
                    return g1 + g2;
                }
                return IndexerEngine.compoundPrincipal(principal, annualCdiRate, multiplier, calDays, 'CALENDAR_365');
            }

            if (tierCap !== null && tierCap >= 0 && principal > tierCap) {
                const p1 = tierCap;
                const p2 = principal - tierCap;
                const g1 = IndexerEngine.compoundByDateSeries(p1, datesList, multiplier, annualCdiRate, options?.historicalRates, 'BUSINESS_252');
                const g2 = IndexerEngine.compoundByDateSeries(p2, datesList, secondaryMultiplier, annualCdiRate, options?.historicalRates, 'BUSINESS_252');
                return g1 + g2;
            }
            return IndexerEngine.compoundByDateSeries(principal, datesList, multiplier, annualCdiRate, options?.historicalRates, 'BUSINESS_252');
        };

        const grossRaw = computeGrossForDates(businessDaysList, calendarDays);
        const totalGrossYieldRaw = Math.max(0, grossRaw - principal);
        const taxes = TaxEngine.calculateTaxes(totalGrossYieldRaw, calendarDays, ruleVersion.tax_rules_config);

        const grossBalance = RoundingEngine.round(grossRaw, 2, roundingMode);
        const totalGrossYield = RoundingEngine.round(totalGrossYieldRaw, 2, roundingMode);
        const iofAmount = RoundingEngine.round(taxes.iofAmount, 2, roundingMode);
        const irAmount = RoundingEngine.round(taxes.irAmount, 2, roundingMode);
        const totalNetYield = RoundingEngine.round(taxes.netYield, 2, roundingMode);
        const netBalance = RoundingEngine.round(principal + totalNetYield, 2, roundingMode);

        // Rendimento do dia: 0 em fins de semana e feriados (exceto convenção CALENDAR_365)
        let dailyYieldGross = 0;
        let dailyYieldNet = 0;

        const accruesToday =
            convention === 'CALENDAR_365'
                ? calendarDays > 0
                : calendarEngine.isBusinessDay(targetDateStr) && businessDays > 0;

        if (accruesToday) {
            const prevDateStr =
                convention === 'CALENDAR_365'
                    ? targetDateStr
                    : calendarEngine.getPreviousBusinessDay(targetDateStr);
            const prevCalDays =
                convention === 'CALENDAR_365'
                    ? Math.max(0, calendarDays - 1)
                    : calendarEngine.getCalendarDays(lot.deposit_date, prevDateStr);
            const prevBizDates = businessDaysList.slice(0, -1);

            const prevGrossRaw = computeGrossForDates(prevBizDates, prevCalDays);
            const prevYieldRaw = Math.max(0, prevGrossRaw - principal);
            const prevTaxes = TaxEngine.calculateTaxes(prevYieldRaw, prevCalDays, ruleVersion.tax_rules_config);
            const prevNetYieldRounded = RoundingEngine.round(prevTaxes.netYield, 2, roundingMode);
            const prevGrossYieldRounded = RoundingEngine.round(prevYieldRaw, 2, roundingMode);

            dailyYieldGross = RoundingEngine.round(Math.max(0, totalGrossYield - prevGrossYieldRounded), 2, roundingMode);
            dailyYieldNet = RoundingEngine.round(Math.max(0, totalNetYield - prevNetYieldRounded), 2, roundingMode);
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
        };
    }
}
