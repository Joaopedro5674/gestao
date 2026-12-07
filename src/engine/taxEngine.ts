import { TaxRulesConfig } from "./types";

const DEFAULT_IOF_TABLE: Record<number, number> = {
    1: 96, 2: 93, 3: 90, 4: 86, 5: 83,
    6: 80, 7: 76, 8: 73, 9: 70, 10: 66,
    11: 63, 12: 60, 13: 56, 14: 53, 15: 50,
    16: 46, 17: 43, 18: 40, 19: 36, 20: 33,
    21: 30, 22: 26, 23: 23, 24: 20, 25: 16,
    26: 13, 27: 10, 28: 6, 29: 3, 30: 0,
};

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
            const custom = taxConfig.iof_table_json[calendarDays] ?? taxConfig.iof_table_json[String(calendarDays) as unknown as number];
            if (custom !== undefined) return Number(custom);
        }
        return DEFAULT_IOF_TABLE[calendarDays] ?? 0;
    }

    public static getIrRate(calendarDays: number, taxConfig?: TaxRulesConfig): number {
        const regime = this.resolveTaxRegime(taxConfig);
        if (regime === 'EXEMPT' || taxConfig?.is_ir_exempt) return 0;

        if (taxConfig?.ir_table_json && Object.keys(taxConfig.ir_table_json).length > 0) {
            const entries = Object.entries(taxConfig.ir_table_json)
                .map(([k, v]) => [Number(k), Number(v)] as [number, number])
                .filter(([k, v]) => Number.isFinite(k) && Number.isFinite(v))
                .sort((a, b) => a[0] - b[0]);

            for (const [maxDays, rate] of entries) {
                if (calendarDays <= maxDays) return rate;
            }
            if (entries.length > 0) return entries[entries.length - 1][1];
        }

        if (calendarDays <= 180) return 22.5;
        if (calendarDays <= 360) return 20.0;
        if (calendarDays <= 720) return 17.5;
        return 15.0;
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
