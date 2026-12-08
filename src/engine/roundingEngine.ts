import { RoundingMode } from "./types";

/**
 * Motor de arredondamento financeiro imune a deriva IEEE-754, notação científica (1e-7) e -0.
 */
export class RoundingEngine {
    public static round(value: number, decimals: number = 2, mode: RoundingMode = 'HALF_EVEN'): number {
        if (!Number.isFinite(value) || value === 0) return 0;

        const sign = value < 0 ? -1 : 1;
        const abs = Math.abs(value);
        if (abs < 1e-12) return 0;

        const factor = Math.pow(10, decimals);
        // Evita bug NaN em `${abs}e${decimals}` quando abs já está em notação científica (ex: 1e-7)
        const absStr = String(abs);
        const shifted = absStr.includes('e') || absStr.includes('E')
            ? abs * factor
            : Number(`${absStr}e${decimals}`);

        let roundedInt: number;
        switch (mode) {
            case 'FLOOR':
                roundedInt = Math.floor(shifted + 1e-12);
                break;
            case 'CEIL':
                roundedInt = Math.ceil(shifted - 1e-12);
                break;
            case 'HALF_EVEN':
            default: {
                const floorVal = Math.floor(shifted);
                const diff = shifted - floorVal;
                const eps = 1e-10;
                if (Math.abs(diff - 0.5) < eps) {
                    roundedInt = floorVal % 2 === 0 ? floorVal : floorVal + 1;
                } else {
                    roundedInt = Math.round(shifted);
                }
                break;
            }
        }

        const result = roundedInt / factor;
        return result === 0 ? 0 : sign * Number(result.toFixed(decimals));
    }

    public static toCents(value: number): number {
        return Math.round(this.round(value, 2) * 100);
    }

    public static fromCents(cents: number): number {
        return Number((cents / 100).toFixed(2));
    }
}
