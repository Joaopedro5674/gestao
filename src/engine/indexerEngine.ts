import { DayCountConvention } from "./types";

/**
 * Motor de Indexação CDI / Renda Fixa no padrão oficial B3 / CETIP / ANBIMA.
 *
 * Padrão oficial:
 *   taxaDiariaCDI = (1 + CDI_anual/100)^(1/252) - 1
 *   fatorDiarioProduto = 1 + taxaDiariaCDI * (percentualCDI / 100)
 */
export class IndexerEngine {
    public static calculateBaseDailyRate(
        annualRatePercent: number,
        convention: DayCountConvention = 'BUSINESS_252'
    ): number {
        const baseDays = convention === 'CALENDAR_365' ? 365 : 252;
        const rateDecimal = annualRatePercent / 100;
        return Math.pow(1 + rateDecimal, 1 / baseDays) - 1;
    }

    public static calculateDailyFactor(
        annualRatePercent: number,
        multiplierPercent: number = 100,
        convention: DayCountConvention = 'BUSINESS_252'
    ): number {
        const baseDailyRate = this.calculateBaseDailyRate(annualRatePercent, convention);
        return 1 + baseDailyRate * (multiplierPercent / 100);
    }

    /**
     * Composição acumulada usando taxa fixa (fallback quando não há série diária).
     */
    public static compoundPrincipal(
        principal: number,
        annualRatePercent: number,
        multiplierPercent: number,
        periods: number,
        convention: DayCountConvention = 'BUSINESS_252'
    ): number {
        if (periods <= 0 || principal <= 0) return Math.max(0, principal);
        const dailyFactor = this.calculateDailyFactor(annualRatePercent, multiplierPercent, convention);
        return principal * Math.pow(dailyFactor, periods);
    }

    /**
     * Composição dia a dia utilizando série histórica de taxas CDI (Map<'YYYY-MM-DD', annualRate>).
     * Para datas sem registro exato, utiliza a taxa histórica imediatamente anterior ou o fallback.
     */
    public static compoundByDateSeries(
        principal: number,
        dates: string[],
        multiplierPercent: number,
        fallbackAnnualRate: number,
        historicalRates?: Map<string, number>,
        convention: DayCountConvention = 'BUSINESS_252'
    ): number {
        if (principal <= 0 || dates.length === 0) return Math.max(0, principal);

        if (!historicalRates || historicalRates.size === 0) {
            return this.compoundPrincipal(principal, fallbackAnnualRate, multiplierPercent, dates.length, convention);
        }

        const sortedKeys = Array.from(historicalRates.keys()).sort();
        let balance = principal;

        for (const dateStr of dates) {
            let annualRate = historicalRates.get(dateStr);
            if (annualRate === undefined) {
                // Busca a última taxa disponível <= dateStr
                for (let i = sortedKeys.length - 1; i >= 0; i--) {
                    if (sortedKeys[i] <= dateStr) {
                        annualRate = historicalRates.get(sortedKeys[i]);
                        break;
                    }
                }
            }
            const usedRate = annualRate ?? fallbackAnnualRate;
            const factor = this.calculateDailyFactor(usedRate, multiplierPercent, convention);
            balance *= factor;
        }

        return balance;
    }

    /**
     * Busca a taxa CDI anualizada oficial (BCB SGS série 12 — taxa diária em % convertida para base 252).
     */
    public static async fetchLatestCdiFromBCB(): Promise<{ rate: number; date: string; source: string } | null> {
        try {
            const response = await fetch(
                'https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados/ultimos/1?formato=json',
                { next: { revalidate: 3600 } }
            );
            if (!response.ok) return null;
            const data = await response.json();
            if (!Array.isArray(data) || data.length === 0) return null;

            const dailyPct = parseFloat(data[0].valor);
            if (!Number.isFinite(dailyPct) || dailyPct <= 0) return null;

            const annualized = (Math.pow(1 + dailyPct / 100, 252) - 1) * 100;
            const [d, m, y] = String(data[0].data).split('/');
            const isoDate = y && m && d ? `${y}-${m}-${d}` : new Date().toISOString().slice(0, 10);

            return {
                rate: Number(annualized.toFixed(2)),
                date: isoDate,
                source: 'BCB_SGS_12',
            };
        } catch {
            return null;
        }
    }
}
