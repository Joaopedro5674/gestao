import type { Imovel, ImovelGasto, ImovelPagamento } from '@/types';
import { getSafeDueDateStr, getTodayBRT } from './dateBrt';
import { roundMoney } from './formatters';

export type RentStatus = 'pago' | 'atrasado' | 'pendente';

/**
 * Regra única de verdade para status de mensalidade de aluguel (usada em Imóveis, Detalhes, Dashboard e Calendário).
 * Considera `imovel.dia_pagamento` também no mês corrente!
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
    if (payment?.status === 'atrasado' || dueDateStr < todayStr) {
        return { status: 'atrasado', dueDateStr };
    }
    return { status: 'pendente', dueDateStr };
}

export interface MonthTimelineCell {
    month: number; // 1..12
    ym: string;    // YYYY-MM
    label: string; // Jan..Dez
    shortLetter: string;
    status: 'pago' | 'atrasado' | 'pendente' | 'futuro';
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
        paymentByYm.set(p.mes_referencia.slice(0, 7), p);
    }

    let overdueCount = 0;
    let pendingCount = 0;

    for (const p of propPayments) {
        const ym = p.mes_referencia.slice(0, 7);
        const { status } = getRentPaymentStatus(p, imovel.dia_pagamento, ym, todayStr);
        if (status === 'atrasado') overdueCount += 1;
        else if (status === 'pendente') pendingCount += 1;
    }

    const currentPayment = paymentByYm.get(currentYm);
    const currentCheck = getRentPaymentStatus(currentPayment, imovel.dia_pagamento, currentYm, todayStr);

    // Se o pagamento do mês atual ainda não foi gerado no banco mas já venceu, contabilizar
    if (!currentPayment && imovel.ativo) {
        if (currentCheck.status === 'atrasado') overdueCount += 1;
        else if (currentCheck.status === 'pendente') pendingCount += 1;
    }

    const currentMonthRevenue =
        currentPayment?.status === 'pago'
            ? roundMoney(Number(currentPayment.valor || imovel.valor_aluguel))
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
        } else if (!p && ym < currentYm) {
            // Mês anterior sem registro (imóvel ainda não tinha contrato ou não havia cobrança)
            status = 'futuro';
        } else {
            status = check.status;
        }

        const amount = p?.status === 'pago' && p.valor ? Number(p.valor) : Number(imovel.valor_aluguel);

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
        currentMonthStatus: currentCheck.status,
        currentMonthDueDateStr: currentCheck.dueDateStr,
        currentMonthRevenue,
        currentMonthExpenses,
        currentMonthNet,
        yearTimeline,
    };
}
