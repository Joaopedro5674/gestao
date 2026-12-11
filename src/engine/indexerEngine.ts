import { DayCountConvention } from "./types";
import { getTodayBRT } from "@/utils/dateBrt";

interface CachedCdi {
    rate: number;
    dailyFactor: number;
    date: string;
    source: string;
    fetchedAt: number;
}

const BCB_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutos
let memoryCdiCache: CachedCdi | null = null;

/**
 * Motor de Indexação CDI / Renda Fixa no padrão oficial B3 / CETIP / ANBIMA.
 * Otimizado com ponteiro duplo O(N + M), cache TTL em memória e timeout seguro contra travamentos do BCB.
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
     * Composição dia a dia em O(N + M) utilizando série histórica ordenada de taxas CDI.
     * Aceita `preSortedKeys` para evitar reordenações repetidas entre lotes.
     */
    public static compoundByDateSeries(
        principal: number,
        dates: string[],
        multiplierPercent: number,
        fallbackAnnualRate: number,
        historicalRates?: Map<string, number>,
        convention: DayCountConvention = 'BUSINESS_252',
        preSortedKeys?: string[],
        historicalDailyFactors?: Map<string, number>
    ): number {
        if (principal <= 0 || dates.length === 0) return Math.max(0, principal);

        if (!historicalRates || historicalRates.size === 0) {
            return this.compoundPrincipal(principal, fallbackAnnualRate, multiplierPercent, dates.length, convention);
        }

        const sortedKeys = preSortedKeys && preSortedKeys.length > 0
            ? preSortedKeys
            : Array.from(historicalRates.keys()).sort();

        const earliestKey = sortedKeys[0];
        const earliestRate = historicalRates.get(earliestKey) ?? fallbackAnnualRate;
        const mult = multiplierPercent / 100;
        let balance = principal;
        let keyIdx = -1;

        for (const dateStr of dates) {
            while (keyIdx + 1 < sortedKeys.length && sortedKeys[keyIdx + 1] <= dateStr) {
                keyIdx += 1;
            }
            const refKey = keyIdx >= 0 ? sortedKeys[keyIdx] : earliestKey;
            const exactDailyFactor =
                convention === 'BUSINESS_252' ? historicalDailyFactors?.get(refKey) : undefined;

            if (exactDailyFactor && exactDailyFactor > 1) {
                balance *= 1 + (exactDailyFactor - 1) * mult;
            } else {
                const usedRate =
                    keyIdx >= 0
                        ? (historicalRates.get(refKey) ?? fallbackAnnualRate)
                        : earliestRate;
                const factor = this.calculateDailyFactor(usedRate, multiplierPercent, convention);
                balance *= factor;
            }
        }

        return balance;
    }

    /**
     * Busca a taxa CDI anualizada oficial (BCB SGS série 12) com timeout (3.5s) e cache em memória (30 min).
     */
    public static async fetchLatestCdiFromBCB(forceRefresh: boolean = false): Promise<{ rate: number; dailyFactor: number; date: string; source: string } | null> {
        if (!forceRefresh && memoryCdiCache && Date.now() - memoryCdiCache.fetchedAt < BCB_CACHE_TTL_MS) {
            return {
                rate: memoryCdiCache.rate,
                dailyFactor: memoryCdiCache.dailyFactor,
                date: memoryCdiCache.date,
                source: memoryCdiCache.source,
            };
        }

        try {
            const response = await fetch(
                'https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados/ultimos/1?formato=json',
                { signal: AbortSignal.timeout(3500), cache: 'no-store' }
            );
            if (!response.ok) return null;
            const data = await response.json();
            if (!Array.isArray(data) || data.length === 0) return null;

            const dailyPct = parseFloat(data[0].valor);
            if (!Number.isFinite(dailyPct) || dailyPct <= 0) return null;

            const dailyFactor = Number((1 + dailyPct / 100).toFixed(12));
            const annualized = (Math.pow(1 + dailyPct / 100, 252) - 1) * 100;
            const [d, m, y] = String(data[0].data).split('/');
            const isoDate = y && m && d ? `${y}-${m}-${d}` : getTodayBRT();

            const result = {
                rate: Number(annualized.toFixed(4)),
                dailyFactor,
                date: isoDate,
                source: 'BCB_SGS_12',
            };
            memoryCdiCache = { ...result, fetchedAt: Date.now() };
            return result;
        } catch {
            return null;
        }
    }

    /**
     * Busca série histórica completa do CDI (BCB SGS 12) para backfill na tabela daily_rates.
     */
    public static async fetchHistoricalCdiSeriesFromBCB(
        startYmd: string,
        endYmd: string
    ): Promise<Array<{ reference_date: string; annual_rate: number; daily_factor: number }>> {
        const toBr = (ymd: string) => {
            const [y, m, d] = ymd.slice(0, 10).split('-');
            return `${d}/${m}/${y}`;
        };

        const url = `https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados?formato=json&dataInicial=${encodeURIComponent(toBr(startYmd))}&dataFinal=${encodeURIComponent(toBr(endYmd))}`;
        const response = await fetch(url, { signal: AbortSignal.timeout(8000), cache: 'no-store' });
        if (!response.ok) {
            throw new Error(`BCB SGS retornou HTTP ${response.status}`);
        }
        const data = await response.json();
        if (!Array.isArray(data)) return [];

        const rows: Array<{ reference_date: string; annual_rate: number; daily_factor: number }> = [];
        for (const item of data) {
            const dailyPct = parseFloat(item.valor);
            const [d, m, y] = String(item.data || '').split('/');
            if (!Number.isFinite(dailyPct) || dailyPct <= 0 || !y || !m || !d) continue;
            const annualized = (Math.pow(1 + dailyPct / 100, 252) - 1) * 100;
            const dailyFactor = 1 + dailyPct / 100;
            rows.push({
                reference_date: `${y}-${m}-${d}`,
                annual_rate: Number(annualized.toFixed(4)),
                daily_factor: Number(dailyFactor.toFixed(12)),
            });
        }
        return rows;
    }
}
