import type { Imovel, ImovelGasto, ImovelPagamento } from '@/types';
import { diffCalendarDays, getSafeDueDateStr, getTodayBRT } from './dateBrt';
import { roundMoney } from './formatters';

export type RentStatus = 'pago' | 'atrasado' | 'pendente';

/**
 * Regra única de verdade para status de mensalidade de aluguel (usada em Imóveis, Detalhes, Dashboard e Calendário).
 * Baseada em `dueDateStr < todayStr` (respeita alterações recentes de `dia_pagamento`).
 */
export function getRentPaymentStatus(
    payment: Pick<ImovelPagamento, 'status' | 'mes_referencia'> | undefined,
    dueDay: number,
    mesReferencia: string,
    todayStr: string = getTodayBRT()
): { status: RentStatus; dueDateStr: string } {
    const [y, m] = mesReferencia.slice(0, 7).split('-').map(Number);
    const dueDateStr = getSafeDueDateStr(y, m, dueDay || 10);

    if (payment?.status === 'pago') {
        return { status: 'pago', dueDateStr };
    }
    if (dueDateStr < todayStr) {
        return { status: 'atrasado', dueDateStr };
    }
    return { status: 'pendente', dueDateStr };
}

/**
 * Calcula multa + juros de mora diários para um aluguel em atraso.
 */
export function calcularEncargosAluguel(
    valorBase: number,
    dueDateStr: string,
    todayStr: string = getTodayBRT(),
    multaPct: number = 0,
    moraDiaPct: number = 0
): {
    diasAtraso: number;
    multa: number;
    mora: number;
    totalAtualizado: number;
} {
    const diasAtraso = Math.max(0, diffCalendarDays(dueDateStr, todayStr));
    if (diasAtraso <= 0 || valorBase <= 0) {
        return { diasAtraso: 0, multa: 0, mora: 0, totalAtualizado: roundMoney(valorBase) };
    }
    const safeMulta = Math.max(0, Number(multaPct) || 0);
    const safeMora = Math.max(0, Number(moraDiaPct) || 0);
    const multa = roundMoney(valorBase * (safeMulta / 100));
    const mora = roundMoney(valorBase * (safeMora / 100) * diasAtraso);
    return {
        diasAtraso,
        multa,
        mora,
        totalAtualizado: roundMoney(valorBase + multa + mora),
    };
}

/**
 * Calcula Cap Rate anualizado (rendimento líquido anual sobre valor de mercado do imóvel).
 */
export function calcularCapRate(
    aluguelMensal: number,
    valorMercado?: number | null,
    despesasMensaisMedias: number = 0
): { monthlyYieldPct: number; annualCapRatePct: number } | null {
    const market = Number(valorMercado || 0);
    if (market <= 0) return null;
    const netMonthly = Math.max(0, Number(aluguelMensal || 0) - Math.max(0, despesasMensaisMedias));
    const monthlyYieldPct = roundMoney((netMonthly / market) * 100);
    const annualCapRatePct = roundMoney(((netMonthly * 12) / market) * 100);
    return { monthlyYieldPct, annualCapRatePct };
}

export interface MonthTimelineCell {
    month: number; // 1..12
    ym: string;    // YYYY-MM
    label: string; // Jan..Dez
    shortLetter: string;
    status: 'pago' | 'atrasado' | 'pendente' | 'futuro' | 'sem_registro';
    amount: number;
    dueDateStr: string;
}

export interface PropertyComputedSummary {
    overdueCount: number;
    pendingCount: number;
    primaryStatus: 'atrasado' | 'pendente' | 'em_dia';
    currentMonthStatus: RentStatus;
    currentMonthDueDateStr: string;
    currentMonthRevenue: number;
    currentMonthExpenses: number;
    currentMonthNet: number;
    yearTimeline: MonthTimelineCell[];
}

const SHORT_MONTHS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

export function getPaidRentAmount(payment: ImovelPagamento, imovel?: Imovel): number {
    if (payment.valor !== null && payment.valor !== undefined && Number(payment.valor) > 0) {
        return roundMoney(Number(payment.valor));
    }
    return roundMoney(Number(imovel?.valor_aluguel || 0));
}

export function getPropertySummary(
    imovel: Imovel,
    allPayments: ImovelPagamento[],
    allExpenses: ImovelGasto[],
    year: number,
    currentYm: string,
    todayStr: string = getTodayBRT()
): PropertyComputedSummary {
    const propPayments = allPayments.filter((p) => p.imovel_id === imovel.id);
    const propExpenses = allExpenses.filter((g) => g.imovel_id === imovel.id);

    const paymentByYm = new Map<string, ImovelPagamento>();
    for (const p of propPayments) {
        const ym = p.mes_referencia.slice(0, 7);
        const existing = paymentByYm.get(ym);
        if (!existing || (p.status === 'pago' && existing.status !== 'pago')) {
            paymentByYm.set(ym, p);
        }
    }

    const contractStartYm = imovel.data_inicio_contrato ? imovel.data_inicio_contrato.slice(0, 7) : null;

    let overdueCount = 0;
    let pendingCount = 0;

    // Imóveis inativos não geram novas cobranças pendentes/atrasadas
    if (imovel.ativo) {
        for (const [ym, p] of paymentByYm.entries()) {
            if (contractStartYm && ym < contractStartYm && p.status !== 'pago') continue;
            const { status } = getRentPaymentStatus(p, imovel.dia_pagamento, ym, todayStr);
            if (status === 'atrasado') overdueCount += 1;
            else if (status === 'pendente') pendingCount += 1;
        }
    }

    const currentPayment = paymentByYm.get(currentYm);
    const currentCheck = getRentPaymentStatus(currentPayment, imovel.dia_pagamento, currentYm, todayStr);

    const isBeforeStart = Boolean(contractStartYm && currentYm < contractStartYm);

    // Se o pagamento do mês atual ainda não foi gerado no banco mas o imóvel está ativo e já iniciou contrato
    if (!currentPayment && imovel.ativo && !isBeforeStart) {
        if (currentCheck.status === 'atrasado') overdueCount += 1;
        else if (currentCheck.status === 'pendente') pendingCount += 1;
    }

    const currentMonthRevenue =
        currentPayment?.status === 'pago'
            ? getPaidRentAmount(currentPayment, imovel)
            : 0;

    const currentMonthExpenses = roundMoney(
        propExpenses
            .filter((g) => g.mes_ref.slice(0, 7) === currentYm)
            .reduce((acc, g) => acc + (Number(g.valor) || 0), 0)
    );

    const currentMonthNet = roundMoney(currentMonthRevenue - currentMonthExpenses);

    const yearTimeline: MonthTimelineCell[] = Array.from({ length: 12 }, (_, idx) => {
        const month = idx + 1;
        const ym = `${year}-${String(month).padStart(2, '0')}`;
        const p = paymentByYm.get(ym);
        const check = getRentPaymentStatus(p, imovel.dia_pagamento, ym, todayStr);

        let status: MonthTimelineCell['status'];
        if (p?.status === 'pago') {
            status = 'pago';
        } else if (ym > currentYm) {
            status = 'futuro';
        } else if (!imovel.ativo) {
            status = 'sem_registro';
        } else if (contractStartYm && ym < contractStartYm) {
            status = 'sem_registro';
        } else if (!p && ym < currentYm) {
            status = 'sem_registro';
        } else {
            status = check.status;
        }

        const amount =
            p?.status === 'pago'
                ? getPaidRentAmount(p, imovel)
                : roundMoney(Number(imovel.valor_aluguel || 0));

        return {
            month,
            ym,
            label: SHORT_MONTHS[idx],
            shortLetter: SHORT_MONTHS[idx][0],
            status,
            amount,
            dueDateStr: check.dueDateStr,
        };
    });

    const primaryStatus: PropertyComputedSummary['primaryStatus'] =
        overdueCount > 0 ? 'atrasado' : pendingCount > 0 ? 'pendente' : 'em_dia';

    return {
        overdueCount,
        pendingCount,
        primaryStatus,
        currentMonthStatus: imovel.ativo ? currentCheck.status : 'pendente',
        currentMonthDueDateStr: currentCheck.dueDateStr,
        currentMonthRevenue,
        currentMonthExpenses,
        currentMonthNet,
        yearTimeline,
    };
}
