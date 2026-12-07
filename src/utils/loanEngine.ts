import type { Emprestimo, EmprestimoMes } from '@/types';
import {
    clampDayToMonth,
    diffCalendarDays,
    formatLocalDateISO,
    getSafeDueDate,
    getSafeDueDateStr,
    getTodayBRT,
} from './dateBrt';
import { roundMoney } from './formatters';

export const DEFAULT_NIS_DAYS: Record<number, number> = {
    1: 18,
    2: 19,
    3: 20,
    4: 21,
    5: 22,
    6: 25,
    7: 26,
    8: 27,
    9: 28,
    0: 29,
};

export function getNisPayDay(finalNis: number, nisCalendar?: Record<number, number>): number {
    if (nisCalendar && nisCalendar[finalNis]) {
        return Math.min(31, Math.max(1, Number(nisCalendar[finalNis])));
    }
    return DEFAULT_NIS_DAYS[finalNis] ?? 20;
}

export interface GeneratedInstallment {
    numero: number;
    mes_referencia: string;  // YYYY-MM
    data_vencimento: string; // YYYY-MM-DD
    valor_juros: number;
}

/**
 * Calcula o vencimento final e o cronograma exato de um Empréstimo Cartão (Benefício/NIS),
 * sempre com clamp de fim de mês (sem overflow em Fevereiro ou meses de 30 dias).
 */
export function calcularCronogramaCartao(
    startDateStr: string,
    finalNis: number,
    meses: number,
    valorRetirada: number,
    nisCalendar?: Record<number, number>
): {
    installments: GeneratedInstallment[];
    dataFim: string;
    dias: number;
} {
    const safeMonths = Math.max(1, Math.floor(Number(meses) || 1));
    const safeRetirada = roundMoney(Math.max(0, Number(valorRetirada) || 0));
    const payDay = getNisPayDay(finalNis, nisCalendar);

    const [startY, startM, startD] = startDateStr.slice(0, 10).split('-').map(Number);
    // Se já passou do dia de pagamento do NIS neste mês (ou é o próprio dia), a 1ª retirada começa no mês seguinte
    const startOffset = startD >= payDay ? 1 : 0;

    const installments: GeneratedInstallment[] = [];
    for (let i = 0; i < safeMonths; i++) {
        const totalMonths = startY * 12 + (startM - 1) + startOffset + i;
        const year = Math.floor(totalMonths / 12);
        const month1to12 = (totalMonths % 12) + 1;
        const dueStr = getSafeDueDateStr(year, month1to12, payDay);
        installments.push({
            numero: i + 1,
            mes_referencia: `${year}-${String(month1to12).padStart(2, '0')}`,
            data_vencimento: dueStr,
            valor_juros: safeRetirada,
        });
    }

    const dataFim = installments[installments.length - 1]?.data_vencimento || startDateStr;
    const dias = Math.max(1, diffCalendarDays(startDateStr, dataFim));

    return { installments, dataFim, dias };
}

/**
 * Compatibilidade direta: calcula data final e dias de um Empréstimo Cartão.
 */
export function calcularVencimentoCartao(
    startDateStr: string,
    finalNis: number,
    meses: number,
    nisCalendar?: Record<number, number>
): { dataFim: string; dias: number } {
    const { dataFim, dias } = calcularCronogramaCartao(startDateStr, finalNis, meses, 0, nisCalendar);
    return { dataFim, dias };
}

/**
 * Cálculo financeiro transparente do Empréstimo Cartão (NÃO esconde prejuízo!).
 */
export function calcularFinanceiroCartao(
    principal: number,
    monthlyWithdrawal: number,
    months: number
): {
    total: number;
    profit: number;
    isLoss: boolean;
    marginPct: number;
    monthlyEquivalentRate: number;
    /** Alias compatível */
    interest: number;
    /** Alias compatível (agora representa a taxa mensal real de lucro sobre o principal) */
    rate: number;
} {
    const safePrincipal = Math.max(0, Number(principal) || 0);
    const safeWithdrawal = Math.max(0, Number(monthlyWithdrawal) || 0);
    const safeMonths = Math.max(1, Math.floor(Number(months) || 1));

    const total = roundMoney(safeWithdrawal * safeMonths);
    const profit = roundMoney(total - safePrincipal);
    const isLoss = profit < 0;
    const marginPct = safePrincipal > 0 ? roundMoney((profit / safePrincipal) * 100) : 0;
    const monthlyEquivalentRate = safePrincipal > 0 ? roundMoney(marginPct / safeMonths) : 0;

    return {
        total,
        profit,
        isLoss,
        marginPct,
        monthlyEquivalentRate,
        interest: Math.max(0, profit),
        rate: monthlyEquivalentRate,
    };
}

/**
 * Cálculo financeiro do Empréstimo Comum (Juros simples pró-rata base 30 dias/mês).
 */
export function calcularFinanceiroComum(
    principal: number,
    monthlyRatePct: number,
    startDateStr: string,
    endDateStr: string
): {
    days: number;
    isValidDates: boolean;
    dailyRatePct: number;
    monthlyInterest: number;
    totalInterest: number;
    totalReceive: number;
} {
    const safePrincipal = Math.max(0, Number(principal) || 0);
    const safeRate = Math.max(0, Number(monthlyRatePct) || 0);
    const rawDays = diffCalendarDays(startDateStr, endDateStr);
    const isValidDates = rawDays >= 1;
    const days = Math.max(0, rawDays);

    const dailyRatePct = safeRate / 30;
    const monthlyInterest = roundMoney((safePrincipal * safeRate) / 100);
    const totalInterest = isValidDates
        ? roundMoney(safePrincipal * (dailyRatePct / 100) * days)
        : 0;
    const totalReceive = roundMoney(safePrincipal + totalInterest);

    return {
        days,
        isValidDates,
        dailyRatePct,
        monthlyInterest,
        totalInterest,
        totalReceive,
    };
}

/**
 * Gera o cronograma exato de parcelas para Empréstimo Comum com Cobrança Mensal (Modelo 2).
 * Garante 1 parcela a cada 30 dias/ciclo mensal e que a soma das parcelas = juros_total_contratado.
 */
export function calcularCronogramaComumMensal(
    principal: number,
    monthlyRatePct: number,
    startDateStr: string,
    endDateStr: string
): GeneratedInstallment[] {
    const calc = calcularFinanceiroComum(principal, monthlyRatePct, startDateStr, endDateStr);
    if (!calc.isValidDates || calc.totalInterest <= 0) return [];

    const [startY, startM, startD] = startDateStr.slice(0, 10).split('-').map(Number);
    const totalCycles = Math.max(1, Math.ceil(calc.days / 30));
    const installments: GeneratedInstallment[] = [];

    let allocatedInterest = 0;

    for (let i = 1; i <= totalCycles; i++) {
        const isLast = i === totalCycles;
        let dueStr: string;
        if (isLast) {
            dueStr = endDateStr.slice(0, 10);
        } else {
            const totalM = startY * 12 + (startM - 1) + i;
            const y = Math.floor(totalM / 12);
            const m = (totalM % 12) + 1;
            dueStr = getSafeDueDateStr(y, m, startD);
            if (dueStr > endDateStr.slice(0, 10)) {
                dueStr = endDateStr.slice(0, 10);
            }
        }

        const valor = isLast
            ? roundMoney(Math.max(0, calc.totalInterest - allocatedInterest))
            : calc.monthlyInterest;

        allocatedInterest = roundMoney(allocatedInterest + valor);

        installments.push({
            numero: i,
            mes_referencia: dueStr.slice(0, 7),
            data_vencimento: dueStr,
            valor_juros: valor,
        });
    }

    return installments;
}

/**
 * Ponto único para gerar o cronograma de parcelas de qualquer modalidade.
 */
export function gerarCronogramaParcelas(params: {
    tipo: 'comum' | 'cartao';
    cobrancaMensal: boolean;
    valorEmprestado: number;
    jurosMensal: number;
    dataInicio: string;
    dataFim: string;
    cartaoFinalNis?: number;
    cartaoQuantidadeMeses?: number;
    cartaoValorRetirada?: number;
    nisCalendar?: Record<number, number>;
}): GeneratedInstallment[] {
    if (params.tipo === 'cartao') {
        const { installments } = calcularCronogramaCartao(
            params.dataInicio,
            params.cartaoFinalNis ?? 1,
            params.cartaoQuantidadeMeses ?? 1,
            params.cartaoValorRetirada ?? 0,
            params.nisCalendar
        );
        return installments;
    }

    if (params.cobrancaMensal) {
        return calcularCronogramaComumMensal(
            params.valorEmprestado,
            params.jurosMensal,
            params.dataInicio,
            params.dataFim
        );
    }

    return [];
}

/**
 * Calcula a data de vencimento de uma parcela salva em emprestimo_meses.
 * Prioriza `data_vencimento` explícita; caso legada, calcula com clamp seguro sem overflow.
 */
export function calcularVencimentoParcela(
    emp: Emprestimo,
    mesReferencia: string,
    nisCalendar?: Record<number, number>,
    explicitDueDate?: string | null
): Date {
    if (explicitDueDate && /^\d{4}-\d{2}-\d{2}/.test(explicitDueDate)) {
        const [y, m, d] = explicitDueDate.slice(0, 10).split('-').map(Number);
        return new Date(y, m - 1, d, 12, 0, 0);
    }

    const [refYear, refMonth] = mesReferencia.slice(0, 7).split('-').map(Number);

    if (emp.tipo === 'cartao') {
        const payDay = getNisPayDay(emp.cartao_final_nis ?? 1, nisCalendar);
        return getSafeDueDate(refYear, refMonth, payDay);
    }

    const [, , startD] = (emp.data_inicio || getTodayBRT()).slice(0, 10).split('-').map(Number);
    const clampedDay = clampDayToMonth(refYear, refMonth, startD || 1);
    const candidate = new Date(refYear, refMonth - 1, clampedDay, 12, 0, 0);
    const candidateStr = formatLocalDateISO(candidate);

    if (emp.data_fim && candidateStr > emp.data_fim.slice(0, 10)) {
        const [ey, em, ed] = emp.data_fim.slice(0, 10).split('-').map(Number);
        return new Date(ey, em - 1, ed, 12, 0, 0);
    }

    return candidate;
}

export interface LoanStatusSummary {
    status: 'pago' | 'atrasado' | 'em_dia';
    isPaid: boolean;
    isOverdue: boolean;
    overdueInstallmentsCount: number;
    paidInstallmentsCount: number;
    totalInstallmentsCount: number;
    totalContractAmount: number;
    paidAmount: number;
    remainingAmount: number;
    profitAmount: number;
    nextDueDateStr: string | null;
}

/**
 * Regra única de verdade para status, saldo restante e progresso de um empréstimo
 * (usada por /loans, /loans/[id], Dashboard, Planilha e Calendário).
 */
export function getLoanStatusSummary(
    emp: Emprestimo,
    allInstallments: EmprestimoMes[],
    nisCalendar?: Record<number, number>,
    todayStr: string = getTodayBRT()
): LoanStatusSummary {
    const isPaid = emp.status === 'pago';
    const isCartao = emp.tipo === 'cartao';
    const installments = allInstallments.filter((m) => m.emprestimo_id === emp.id);

    const totalContractAmount = isCartao
        ? roundMoney(
              emp.cartao_valor_retirada && emp.cartao_quantidade_meses
                  ? Number(emp.cartao_valor_retirada) * Number(emp.cartao_quantidade_meses)
                  : Number(emp.valor_emprestado) + Number(emp.juros_total_contratado || 0)
          )
        : roundMoney(Number(emp.valor_emprestado) + Number(emp.juros_total_contratado || 0));

    const profitAmount = roundMoney(totalContractAmount - Number(emp.valor_emprestado));

    const paidInstallments = installments.filter((m) => m.pago);
    const unpaidInstallments = installments.filter((m) => !m.pago);
    const paidInstallmentsSum = roundMoney(
        paidInstallments.reduce((acc, m) => acc + (Number(m.valor_juros) || 0), 0)
    );

    const paidAmount = isPaid ? totalContractAmount : paidInstallmentsSum;
    const remainingAmount = isPaid ? 0 : roundMoney(Math.max(0, totalContractAmount - paidAmount));

    let overdueInstallmentsCount = 0;
    let nextDueDateStr: string | null = null;

    if (!isPaid) {
        if (installments.length > 0) {
            const dueDates = unpaidInstallments
                .map((m) => formatLocalDateISO(calcularVencimentoParcela(emp, m.mes_referencia, nisCalendar, m.data_vencimento)))
                .sort();
            for (const d of dueDates) {
                if (d < todayStr) overdueInstallmentsCount += 1;
            }
            nextDueDateStr = dueDates[0] || emp.data_fim?.slice(0, 10) || null;
        } else {
            nextDueDateStr = emp.data_fim?.slice(0, 10) || null;
        }
    }

    const contractFinalOverdue = !isPaid && Boolean(emp.data_fim && emp.data_fim.slice(0, 10) < todayStr);
    const isOverdue = !isPaid && (contractFinalOverdue || overdueInstallmentsCount > 0);

    return {
        status: isPaid ? 'pago' : isOverdue ? 'atrasado' : 'em_dia',
        isPaid,
        isOverdue,
        overdueInstallmentsCount,
        paidInstallmentsCount: paidInstallments.length,
        totalInstallmentsCount: installments.length,
        totalContractAmount,
        paidAmount,
        remainingAmount,
        profitAmount,
        nextDueDateStr,
    };
}
