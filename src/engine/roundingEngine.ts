import { RoundingMode } from "./types";

/**
 * Motor de arredondamento financeiro sem deriva IEEE-754 e com suporte correto a negativos.
 */
export class RoundingEngine {
    public static round(value: number, decimals: number = 2, mode: RoundingMode = 'HALF_EVEN'): number {
        if (!Number.isFinite(value) || value === 0) return 0;

        const sign = value < 0 ? -1 : 1;
        const abs = Math.abs(value);
        const factor = Math.pow(10, decimals);

        // Shift decimal usando exponencial para evitar erros como 1.005 * 100 = 100.49999999999999
        const shifted = Number(`${abs}e${decimals}`);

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
