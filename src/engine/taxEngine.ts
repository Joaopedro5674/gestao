import { TaxRulesConfig } from "./types";

const DEFAULT_IOF_TABLE: Record<number, number> = {
    1: 96, 2: 93, 3: 90, 4: 86, 5: 83,
    6: 80, 7: 76, 8: 73, 9: 70, 10: 66,
    11: 63, 12: 60, 13: 56, 14: 53, 15: 50,
    16: 46, 17: 43, 18: 40, 19: 36, 20: 33,
    21: 30, 22: 26, 23: 23, 24: 20, 25: 16,
    26: 13, 27: 10, 28: 6, 29: 3, 30: 0,
};

const DEFAULT_IR_BRACKETS: Array<{ maxDays: number; rate: number }> = [
    { maxDays: 180, rate: 22.5 },
    { maxDays: 360, rate: 20.0 },
    { maxDays: 720, rate: 17.5 },
    { maxDays: 999999, rate: 15.0 },
];

/**
 * Normaliza alíquotas gravadas em decimal (ex: 0.96 -> 96%, 0.225 -> 22.5%)
 * ou percentual (96 -> 96%, 22.5 -> 22.5%), eliminando o bug de 100x do seed legado.
 */
function normalizeRatePercent(raw: number): number {
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return raw <= 1 ? Number((raw * 100).toFixed(4)) : raw;
}

function parseIrBrackets(taxConfig?: TaxRulesConfig): Array<{ maxDays: number; rate: number }> {
    const raw = taxConfig?.ir_table_json;
    if (!raw) return DEFAULT_IR_BRACKETS;

    if (Array.isArray(raw) && raw.length > 0) {
        const parsed = raw
            .map((item) => ({
                maxDays: Number(item?.max_days),
                rate: normalizeRatePercent(Number(item?.rate)),
            }))
            .filter((b) => Number.isFinite(b.maxDays) && b.maxDays > 0 && Number.isFinite(b.rate))
            .sort((a, b) => a.maxDays - b.maxDays);
        if (parsed.length > 0) return parsed;
    }

    if (typeof raw === 'object' && !Array.isArray(raw) && Object.keys(raw).length > 0) {
        const parsed = Object.entries(raw)
            .map(([k, v]) => ({
                maxDays: Number(k),
                rate: normalizeRatePercent(Number(v)),
            }))
            .filter((b) => Number.isFinite(b.maxDays) && b.maxDays > 0 && Number.isFinite(b.rate))
            .sort((a, b) => a.maxDays - b.maxDays);
        if (parsed.length > 0) return parsed;
    }

    return DEFAULT_IR_BRACKETS;
}

/**
 * Motor Tributário de Renda Fixa Brasil (IOF regressivo 1..30 dias + IR regressivo 180/360/720+ dias).
 */
export class TaxEngine {
    public static resolveTaxRegime(taxConfig?: TaxRulesConfig): 'STANDARD' | 'NO_IOF' | 'EXEMPT' {
        if (!taxConfig) return 'STANDARD';
        if (taxConfig.is_exempt || (taxConfig.is_iof_exempt && taxConfig.is_ir_exempt)) {
            return 'EXEMPT';
        }
        if (taxConfig.is_iof_exempt) {
            return 'NO_IOF';
        }
        const code = (taxConfig.code || '').toUpperCase();
        if (code.includes('ISENTO') || code.includes('LCI') || code.includes('LCA') || code.includes('EXEMPT')) {
            return 'EXEMPT';
        }
        const hasNoIofTable =
            taxConfig.iof_table_json &&
            Object.keys(taxConfig.iof_table_json).length === 0 &&
            (code.includes('NO_IOF') || code.includes('SEM_IOF'));
        if (hasNoIofTable || code.includes('NO_IOF') || code.includes('SEM_IOF')) {
            return 'NO_IOF';
        }
        return 'STANDARD';
    }

    public static getIofRate(calendarDays: number, taxConfig?: TaxRulesConfig): number {
        const regime = this.resolveTaxRegime(taxConfig);
        if (regime === 'EXEMPT' || regime === 'NO_IOF') return 0;
        if (calendarDays <= 0 || calendarDays >= 30) return 0;

        if (taxConfig?.iof_table_json && Object.keys(taxConfig.iof_table_json).length > 0) {
            const custom =
                taxConfig.iof_table_json[calendarDays] ??
                taxConfig.iof_table_json[String(calendarDays) as unknown as number];
            if (custom !== undefined) {
                return normalizeRatePercent(Number(custom));
            }
        }
        return DEFAULT_IOF_TABLE[calendarDays] ?? 0;
    }

    public static getIrRate(calendarDays: number, taxConfig?: TaxRulesConfig): number {
        const regime = this.resolveTaxRegime(taxConfig);
        if (regime === 'EXEMPT' || taxConfig?.is_ir_exempt) return 0;

        const brackets = parseIrBrackets(taxConfig);
        for (const bracket of brackets) {
            if (calendarDays <= bracket.maxDays) return bracket.rate;
        }
        return brackets[brackets.length - 1]?.rate ?? 15.0;
    }

    /**
     * Informa quantos dias faltam para a próxima queda de alíquota de IR (181d -> 20%, 361d -> 17,5%, 721d -> 15%).
     */
    public static getNextIrBracketInfo(
        calendarDays: number,
        taxConfig?: TaxRulesConfig
    ): { nextRatePct: number | null; daysUntilDrop: number | null } {
        const regime = this.resolveTaxRegime(taxConfig);
        if (regime === 'EXEMPT' || taxConfig?.is_ir_exempt) {
            return { nextRatePct: null, daysUntilDrop: null };
        }
        const brackets = parseIrBrackets(taxConfig);
        for (let i = 0; i < brackets.length - 1; i++) {
            const cur = brackets[i];
            const next = brackets[i + 1];
            if (calendarDays <= cur.maxDays && next.rate < cur.rate) {
                return {
                    nextRatePct: next.rate,
                    daysUntilDrop: Math.max(1, cur.maxDays + 1 - calendarDays),
                };
            }
        }
        return { nextRatePct: null, daysUntilDrop: null };
    }

    public static calculateTaxes(
        grossYield: number,
        calendarDays: number,
        taxConfig?: TaxRulesConfig
    ): {
        iofRatePercent: number;
        iofAmount: number;
        irRatePercent: number;
        irAmount: number;
        netYield: number;
    } {
        if (grossYield <= 0) {
            return {
                iofRatePercent: 0,
                iofAmount: 0,
                irRatePercent: 0,
                irAmount: 0,
                netYield: grossYield,
            };
        }

        const iofRatePercent = this.getIofRate(calendarDays, taxConfig);
        const iofAmount = grossYield * (iofRatePercent / 100);

        const yieldAfterIof = Math.max(0, grossYield - iofAmount);
        const irRatePercent = this.getIrRate(calendarDays, taxConfig);
        const irAmount = yieldAfterIof * (irRatePercent / 100);

        const netYield = Math.max(0, grossYield - iofAmount - irAmount);

        return {
            iofRatePercent,
            iofAmount,
            irRatePercent,
            irAmount,
            netYield,
        };
    }
}
