import { RoundingEngine } from "./roundingEngine";

/**
 * Validador de divergências entre o saldo informado no app do banco e o saldo calculado pelo motor.
 */
export class DivergenceValidator {
    public static auditDivergence(userReportedBalance: number, calculatedBalance: number): {
        userReported: number;
        calculated: number;
        divergenceCents: number;
        status: 'MATCH' | 'DIVERGENT' | 'ADJUSTED';
        message: string;
    } {
        const userReported = RoundingEngine.round(userReportedBalance, 2);
        const calculated = RoundingEngine.round(calculatedBalance, 2);
        const divergenceCents = RoundingEngine.round(userReported - calculated, 2);

        if (Math.abs(divergenceCents) < 0.005) {
            return {
                userReported,
                calculated,
                divergenceCents: 0,
                status: 'MATCH',
                message: 'Saldos perfeitamente conciliados (0 centavos de diferença).',
            };
        }

        const absDiffStr = Math.abs(divergenceCents).toFixed(2).replace('.', ',');
        return {
            userReported,
            calculated,
            divergenceCents,
            status: 'DIVERGENT',
            message: `Divergência de R$ ${absDiffStr} (${divergenceCents > 0 ? 'Sobra no Banco' : 'Sobra no Motor'}).`,
        };
    }
}
