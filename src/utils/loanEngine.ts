import type { Emprestimo, EmprestimoAmortizacao, EmprestimoMes } from '@/types';
import {
    clampDayToMonth,
    diffCalendarDays,
    formatLocalDateISO,
    getSafeDueDate,
    getSafeDueDateStr,
    getTodayBRT,
    isValidYmd,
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

export interface GeneratedInstallment {
    numero: number;
    mes_referencia: string;  // YYYY-MM
    data_vencimento: string; // YYYY-MM-DD
    valor_juros: number;
}

export function getNisPayDay(finalNis: number, nisCalendar?: Record<number, number>): number {
    const digit = ((Math.floor(Number(finalNis)) % 10) + 10) % 10;
    const configured = nisCalendar?.[digit];
    if (configured && configured >= 1 && configured <= 31) {
        return Math.floor(configured);
    }
    return DEFAULT_NIS_DAYS[digit] ?? 20;
}

/**
 * Calcula o cronograma exato de retiradas mensais para Empréstimo Cartão (NIS).
 * Corrige clamp em meses curtos (ex: Fevereiro dia 28 vs NIS dia 29) e datas inválidas.
 */
export function calcularCronogramaCartao(
    startDateStr: string,
    finalNis: number,
    meses: number,
    valorRetiradaMensal: number,
    nisCalendar?: Record<number, number>
): {
    installments: GeneratedInstallment[];
    dataFim: string;
    dias: number;
    isValidDates: boolean;
} {
    const cleanStart = (startDateStr || '').slice(0, 10);
    if (!isValidYmd(cleanStart)) {
        return { installments: [], dataFim: '', dias: 0, isValidDates: false };
    }

    const safeMonths = Math.max(1, Math.min(60, Math.floor(Number(meses) || 1)));
    const safeRetirada = roundMoney(Math.max(0, Number(valorRetiradaMensal) || 0));
    const payDay = getNisPayDay(finalNis, nisCalendar);

    const [startY, startM, startD] = cleanStart.split('-').map(Number);
    const clampedStartMonthPayDay = clampDayToMonth(startY, startM, payDay);
    const startOffset = startD >= clampedStartMonthPayDay ? 1 : 0;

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

    const dataFim = installments[installments.length - 1]?.data_vencimento || cleanStart;
    const dias = Math.max(1, diffCalendarDays(cleanStart, dataFim));

    return { installments, dataFim, dias, isValidDates: true };
}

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
 * Calcula Taxa Interna de Retorno (TIR / IRR) mensal efetiva para um fluxo de parcelas iguais (Cartão NIS).
 * Resolve: principal = withdrawal * (1 - (1 + r)^(-n)) / r via bisseção estável.
 */
export function calcularTirMensalCartao(
    principal: number,
    monthlyWithdrawal: number,
    months: number
): number {
    if (principal <= 0 || monthlyWithdrawal <= 0 || months <= 0) return 0;
    const total = monthlyWithdrawal * months;
    if (Math.abs(total - principal) < 0.01) return 0;

    const npv = (r: number) => {
        if (Math.abs(r) < 1e-9) return total - principal;
        return monthlyWithdrawal * ((1 - Math.pow(1 + r, -months)) / r) - principal;
    };

    let low = -0.95;
    let high = 5.0; // até 500% a.m.
    for (let iter = 0; iter < 60; iter++) {
        const mid = (low + high) / 2;
        if (npv(mid) > 0) low = mid;
        else high = mid;
    }
    return roundMoney(((low + high) / 2) * 100);
}

/**
 * Cálculo financeiro transparente do Empréstimo Cartão (separa lucro real de principal + TIR mensal).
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
    monthlyIrrPct: number;
    profitPerInstallment: number;
    principalPerInstallment: number;
    interest: number;
    rate: number;
} {
    const safePrincipal = Math.max(0, Number(principal) || 0);
    const safeWithdrawal = Math.max(0, Number(monthlyWithdrawal) || 0);
    const safeMonths = Math.max(1, Math.min(60, Math.floor(Number(months) || 1)));

    const total = roundMoney(safeWithdrawal * safeMonths);
    const profit = roundMoney(total - safePrincipal);
    const isLoss = profit < 0;
    const rawMarginPct = safePrincipal > 0 ? (profit / safePrincipal) * 100 : 0;
    const marginPct = roundMoney(rawMarginPct);
    const monthlyEquivalentRate = safePrincipal > 0 ? roundMoney(rawMarginPct / safeMonths) : 0;
    const monthlyIrrPct = calcularTirMensalCartao(safePrincipal, safeWithdrawal, safeMonths);
    const profitPerInstallment = roundMoney(Math.max(0, profit) / safeMonths);
    const principalPerInstallment = roundMoney(Math.min(safePrincipal, total) / safeMonths);

    return {
        total,
        profit,
        isLoss,
        marginPct,
        monthlyEquivalentRate,
        monthlyIrrPct,
        profitPerInstallment,
        principalPerInstallment,
        interest: Math.max(0, profit),
        rate: Math.max(0, monthlyEquivalentRate),
    };
}

/**
 * Separa quanto de uma parcela paga de Cartão NIS é LUCRO REAL e quanto é RETORNO DE PRINCIPAL.
 */
export function calcularLucroParcelaCartao(
    emp: Pick<Emprestimo, 'tipo' | 'valor_emprestado' | 'cartao_valor_retirada' | 'cartao_quantidade_meses' | 'juros_total_contratado'>,
    parcelAmount?: number
): { lucro: number; principalRetornado: number } {
    if (emp.tipo !== 'cartao') {
        const val = roundMoney(Number(parcelAmount || 0));
        return { lucro: val, principalRetornado: 0 };
    }
    const months = Math.max(1, Number(emp.cartao_quantidade_meses) || 1);
    const totalContract =
        emp.cartao_valor_retirada && emp.cartao_quantidade_meses
            ? Number(emp.cartao_valor_retirada) * months
            : Number(emp.valor_emprestado) + Number(emp.juros_total_contratado || 0);
    const val = roundMoney(Number(parcelAmount ?? emp.cartao_valor_retirada ?? 0));
    if (totalContract <= 0 || val <= 0) return { lucro: 0, principalRetornado: 0 };

    const totalProfit = Math.max(0, totalContract - Number(emp.valor_emprestado || 0));
    const profitRatio = totalProfit / totalContract;
    const lucro = roundMoney(val * profitRatio);
    const principalRetornado = roundMoney(Math.max(0, val - lucro));
    return { lucro, principalRetornado };
}

/**
 * Cálculo financeiro do Empréstimo Comum (Juros diários pró-rata base 30 dias/mês, contando desde o 1º dia).
 * Suporta:
 *  - Juros Pós-Fixados (no vencimento)
 *  - Juros Antecipados (descontados na hora do capital entregue)
 *  - Abatimentos/Amortizações parciais do saldo devedor (cálculo por trecho diário exato!)
 */
export function calcularFinanceiroComum(
    principal: number,
    monthlyRatePct: number,
    startDateStr: string,
    endDateStr: string,
    options?: {
        jurosAntecipados?: boolean;
        amortizacoes?: Array<{ valor_amortizado: number; data_amortizacao: string }>;
    }
): {
    days: number;
    isValidDates: boolean;
    dailyRatePct: number;
    monthlyInterest: number;
    totalInterest: number;
    totalReceive: number;
    valorLiquidoEntregue: number;
    saldoDevedorAtual: number;
    totalAmortizado: number;
} {
    const safePrincipal = roundMoney(Math.max(0, Number(principal) || 0));
    // Preserva até 6 casas decimais na taxa (% a.m.) para suportar valores mensais exatos (ex: R$ 1.000 / R$ 75.000 = 1,333333% a.m.)
    const safeRate = Number(Math.max(0, Number(monthlyRatePct) || 0).toFixed(6));
    const cleanStart = (startDateStr || '').slice(0, 10);
    const cleanEnd = (endDateStr || '').slice(0, 10);

    const validInputs = isValidYmd(cleanStart) && isValidYmd(cleanEnd);
    const rawDays = validInputs ? diffCalendarDays(cleanStart, cleanEnd) : 0;
    const isValidDates = validInputs && rawDays >= 1;
    const days = Math.max(0, rawDays);

    const dailyRatePct = safeRate / 30;
    const jurosAntecipados = Boolean(options?.jurosAntecipados);

    const sortedAmorts = [...(options?.amortizacoes || [])]
        .filter((a) => Number(a.valor_amortizado) > 0 && isValidYmd((a.data_amortizacao || '').slice(0, 10)))
        .sort((a, b) => a.data_amortizacao.slice(0, 10).localeCompare(b.data_amortizacao.slice(0, 10)));

    const totalAmortizado = roundMoney(
        Math.min(
            safePrincipal,
            sortedAmorts.reduce((acc, a) => acc + (Number(a.valor_amortizado) || 0), 0)
        )
    );
    const saldoDevedorAtual = roundMoney(Math.max(0, safePrincipal - totalAmortizado));
    const monthlyInterest = roundMoney((saldoDevedorAtual * safeRate) / 100);

    let totalInterest = 0;
    if (isValidDates) {
        if (jurosAntecipados || sortedAmorts.length === 0) {
            // Juros antecipados são fixados na origem sobre o capital contratado; sem amortizações = cálculo direto
            totalInterest = roundMoney(safePrincipal * (dailyRatePct / 100) * days);
        } else {
            // Cálculo por trecho diário exato conforme cada abatimento reduz o saldo devedor!
            let currentBalance = safePrincipal;
            let cursorDate = cleanStart;
            let rawAccrued = 0;

            for (const amort of sortedAmorts) {
                const amortDate = amort.data_amortizacao.slice(0, 10);
                const clampedDate = amortDate < cleanStart ? cleanStart : amortDate > cleanEnd ? cleanEnd : amortDate;
                const segDays = Math.max(0, diffCalendarDays(cursorDate, clampedDate));
                if (segDays > 0 && currentBalance > 0) {
                    rawAccrued += currentBalance * (dailyRatePct / 100) * segDays;
                }
                currentBalance = Math.max(0, roundMoney(currentBalance - Number(amort.valor_amortizado)));
                cursorDate = clampedDate;
            }

            const remainingDays = Math.max(0, diffCalendarDays(cursorDate, cleanEnd));
            if (remainingDays > 0 && currentBalance > 0) {
                rawAccrued += currentBalance * (dailyRatePct / 100) * remainingDays;
            }
            totalInterest = roundMoney(rawAccrued);
        }
    }

    const valorLiquidoEntregue = jurosAntecipados
        ? roundMoney(Math.max(0, safePrincipal - totalInterest))
        : safePrincipal;

    // Se juros antecipados: cliente já deixou os juros na origem, então no vencimento devolve apenas o principal contratado!
    const totalReceive = jurosAntecipados
        ? safePrincipal
        : roundMoney(safePrincipal + totalInterest);

    return {
        days,
        isValidDates,
        dailyRatePct,
        monthlyInterest,
        totalInterest,
        totalReceive,
        valorLiquidoEntregue,
        saldoDevedorAtual,
        totalAmortizado,
    };
}

/**
 * Gera o cronograma mensal para Empréstimo Comum com Cobrança Mensal (Modelo 2).
 * CORRIGIDO (P0): avança por meses reais de calendário (NUNCA gera 2 parcelas no mesmo mês ou na mesma data!)
 * e mantém juros pró-rata diários exatos desde o 1º dia, unificando sobras finais curtas na última parcela.
 */
export function calcularCronogramaComumMensal(
    principal: number,
    monthlyRatePct: number,
    startDateStr: string,
    endDateStr: string
): GeneratedInstallment[] {
    const calc = calcularFinanceiroComum(principal, monthlyRatePct, startDateStr, endDateStr);
    if (!calc.isValidDates || calc.totalInterest <= 0) return [];

    const cleanStart = startDateStr.slice(0, 10);
    const cleanEnd = endDateStr.slice(0, 10);
    const [startY, startM, startD] = cleanStart.split('-').map(Number);

    // 1. Constrói datas de vencimento mês a mês real até alcançar cleanEnd, registrando quantos dias extras/faltantes há no ciclo final
    const dueDates: string[] = [];
    let fullCyclesBeforeTail = 0;
    let tailAnchorDate = cleanStart;
    let reachedExactCycleEnd = false;

    for (let i = 1; i <= 120; i++) {
        const totalM = startY * 12 + (startM - 1) + i;
        const y = Math.floor(totalM / 12);
        const m = (totalM % 12) + 1;
        const candidate = getSafeDueDateStr(y, m, startD);
        if (candidate === cleanEnd) {
            dueDates.push(cleanEnd);
            fullCyclesBeforeTail = dueDates.length;
            reachedExactCycleEnd = true;
            break;
        }
        if (candidate > cleanEnd) {
            dueDates.push(cleanEnd);
            break;
        }
        dueDates.push(candidate);
        fullCyclesBeforeTail = dueDates.length;
        tailAnchorDate = candidate;
    }

    let unifiedShortTailDays = 0;
    if (dueDates.length === 0) {
        dueDates.push(cleanEnd);
    } else if (!reachedExactCycleEnd && dueDates[dueDates.length - 1] < cleanEnd) {
        const prev = dueDates[dueDates.length - 1];
        const gapDays = diffCalendarDays(prev, cleanEnd);
        const sameMonth = prev.slice(0, 7) === cleanEnd.slice(0, 7);
        // Unifica na última parcela se cair no mesmo mês ou se sobrar <= 7 dias (evita cobrança avulsa de R$ 16,67 no dia seguinte!)
        if (sameMonth || gapDays <= 7) {
            dueDates[dueDates.length - 1] = cleanEnd;
            unifiedShortTailDays = gapDays;
        } else {
            dueDates.push(cleanEnd);
        }
    } else if (!reachedExactCycleEnd && dueDates.length >= 2) {
        const prev = dueDates[dueDates.length - 2];
        const last = dueDates[dueDates.length - 1];
        const gapDays = diffCalendarDays(prev, last);
        if (prev.slice(0, 7) === last.slice(0, 7) || gapDays <= 7) {
            dueDates.splice(dueDates.length - 2, 1);
            unifiedShortTailDays = gapDays;
        }
    }

    // 2. Cada mês calendário cheio recebe exatamente o juros mensal contratado (sem distorção de 365 vs 360 dias);
    // somente frações reais de mês (dias extras ou período < 1 mês) são cobradas pró-rata dia (base 30d).
    const safePrincipal = roundMoney(Math.max(0, Number(principal) || 0));
    const installments: GeneratedInstallment[] = [];

    for (let idx = 0; idx < dueDates.length; idx++) {
        const dueStr = dueDates[idx];
        const isLast = idx === dueDates.length - 1;
        let valor: number;

        if (!isLast) {
            valor = calc.monthlyInterest;
        } else if (reachedExactCycleEnd) {
            valor = calc.monthlyInterest;
        } else if (unifiedShortTailDays > 0) {
            // Último ciclo cheio + sobra curta unificada (<= 7 dias ou mesmo mês)
            const extraProRata = roundMoney(safePrincipal * (calc.dailyRatePct / 100) * unifiedShortTailDays);
            valor = roundMoney(calc.monthlyInterest + extraProRata);
        } else if (fullCyclesBeforeTail === dueDates.length) {
            valor = calc.monthlyInterest;
        } else {
            // Ciclo final parcial (ex: 15 dias após o último vencimento mensal ou contrato menor que 1 mês)
            const partialDays = Math.max(1, diffCalendarDays(tailAnchorDate, cleanEnd));
            valor = roundMoney(safePrincipal * (calc.dailyRatePct / 100) * partialDays);
        }

        if (valor <= 0 && !isLast) continue;

        installments.push({
            numero: installments.length + 1,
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
    jurosAntecipados?: boolean;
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

    if (params.cobrancaMensal && !params.jurosAntecipados) {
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
 * Calcula multa + juros de mora diários sobre qualquer parcela ou contrato vencido.
 */
export function calcularEncargosEmprestimo(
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
 * Calcula a data de vencimento de uma parcela salva em emprestimo_meses.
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
    daysOverdue: number;
    overdueInstallmentsCount: number;
    paidInstallmentsCount: number;
    totalInstallmentsCount: number;
    totalContractAmount: number;
    paidAmount: number;
    remainingAmount: number;
    principalRestante: number;
    jurosPendentes: number;
    totalAmortizado: number;
    valorLiquidoEntregue: number;
    profitAmount: number;
    nextDueDateStr: string | null;
}

/**
 * Regra única de verdade para status, saldo devedor, amortizações, juros antecipados e progresso.
 */
export function getLoanStatusSummary(
    emp: Emprestimo,
    allInstallments: EmprestimoMes[],
    nisCalendar?: Record<number, number>,
    todayStr: string = getTodayBRT(),
    allAmortizations: EmprestimoAmortizacao[] = []
): LoanStatusSummary {
    const isPaid = emp.status === 'pago';
    const isCartao = emp.tipo === 'cartao';
    const isAntecipado = !isCartao && Boolean(emp.juros_antecipados);
    const principalInicial = roundMoney(Number(emp.valor_emprestado || 0));

    const installments = allInstallments.filter((m) => m.emprestimo_id === emp.id);
    const amortizations = allAmortizations.filter((a) => a.emprestimo_id === emp.id);

    const totalAmortizado = roundMoney(
        Math.min(
            principalInicial,
            amortizations.reduce((acc, a) => acc + (Number(a.valor_amortizado) || 0), 0)
        )
    );

    const paidInstallments = installments.filter((m) => m.pago);
    const unpaidInstallments = installments.filter((m) => !m.pago);
    const paidInstallmentsSum = roundMoney(
        paidInstallments.reduce((acc, m) => acc + (Number(m.valor_juros) || 0), 0)
    );
    const unpaidInstallmentsSum = roundMoney(
        unpaidInstallments.reduce((acc, m) => acc + (Number(m.valor_juros) || 0), 0)
    );
    const totalInstallmentsSum = roundMoney(paidInstallmentsSum + unpaidInstallmentsSum);

    let totalContractAmount = 0;
    let profitAmount = 0;
    let paidAmount = 0;
    let remainingAmount = 0;
    let principalRestante = 0;
    let jurosPendentes = 0;
    let valorLiquidoEntregue = principalInicial;

    if (isCartao) {
        totalContractAmount =
            installments.length > 0
                ? totalInstallmentsSum
                : roundMoney(
                      emp.cartao_valor_retirada && emp.cartao_quantidade_meses
                          ? Number(emp.cartao_valor_retirada) * Number(emp.cartao_quantidade_meses)
                          : principalInicial + Number(emp.juros_total_contratado || 0)
                  );
        profitAmount = roundMoney(totalContractAmount - principalInicial);
        paidAmount = isPaid ? totalContractAmount : paidInstallmentsSum;
        remainingAmount = isPaid ? 0 : roundMoney(Math.max(0, totalContractAmount - paidAmount));

        // Principal ainda na rua no Cartão NIS (desconta a fração de principal já recuperada nas retiradas pagas)
        const principalRecovered = paidInstallments.reduce(
            (acc, m) => acc + calcularLucroParcelaCartao(emp, Number(m.valor_juros)).principalRetornado,
            0
        );
        principalRestante = isPaid ? 0 : roundMoney(Math.max(0, principalInicial - principalRecovered));
        jurosPendentes = isPaid ? 0 : roundMoney(Math.max(0, remainingAmount - principalRestante));
    } else if (isAntecipado) {
        // Juros descontados na hora: lucro já garantido na origem; cliente devolve apenas o principal contratado
        profitAmount = roundMoney(Number(emp.juros_total_contratado || 0));
        valorLiquidoEntregue = roundMoney(Math.max(0, principalInicial - profitAmount));
        totalContractAmount = principalInicial;
        paidAmount = isPaid ? principalInicial : totalAmortizado;
        principalRestante = isPaid ? 0 : roundMoney(Math.max(0, principalInicial - totalAmortizado));
        jurosPendentes = 0;
        remainingAmount = principalRestante;
    } else if (emp.cobranca_mensal || installments.length > 0) {
        // Modelo 2 (Juros Mensais): soma real das parcelas + principal
        const totalInterest = installments.length > 0 ? totalInstallmentsSum : roundMoney(Number(emp.juros_total_contratado || 0));
        profitAmount = totalInterest;
        totalContractAmount = roundMoney(principalInicial + totalInterest);
        principalRestante = isPaid ? 0 : roundMoney(Math.max(0, principalInicial - totalAmortizado));
        jurosPendentes = isPaid ? 0 : unpaidInstallmentsSum;
        paidAmount = isPaid ? totalContractAmount : roundMoney(paidInstallmentsSum + totalAmortizado);
        remainingAmount = isPaid ? 0 : roundMoney(principalRestante + jurosPendentes);
    } else {
        // Pagamento Único pós-fixado (suporta amortização parcial com recálculo pró-rata por trecho!)
        const recalc =
            amortizations.length > 0
                ? calcularFinanceiroComum(
                      principalInicial,
                      Number(emp.juros_mensal || 0),
                      emp.data_inicio,
                      emp.data_fim,
                      { amortizacoes: amortizations }
                  )
                : null;
        profitAmount = recalc ? recalc.totalInterest : roundMoney(Number(emp.juros_total_contratado || 0));
        totalContractAmount = roundMoney(principalInicial + profitAmount);
        principalRestante = isPaid ? 0 : roundMoney(Math.max(0, principalInicial - totalAmortizado));
        jurosPendentes = isPaid ? 0 : profitAmount;
        paidAmount = isPaid ? totalContractAmount : totalAmortizado;
        remainingAmount = isPaid ? 0 : roundMoney(principalRestante + jurosPendentes);
    }

    let overdueInstallmentsCount = 0;
    let nextDueDateStr: string | null = null;
    let earliestOverdueDate: string | null = null;

    if (!isPaid) {
        if (installments.length > 0) {
            const dueDates = unpaidInstallments
                .map((m) => formatLocalDateISO(calcularVencimentoParcela(emp, m.mes_referencia, nisCalendar, m.data_vencimento)))
                .sort();
            for (const d of dueDates) {
                if (d < todayStr) {
                    overdueInstallmentsCount += 1;
                    if (!earliestOverdueDate) earliestOverdueDate = d;
                }
            }
            nextDueDateStr = dueDates[0] || emp.data_fim?.slice(0, 10) || null;
        } else {
            nextDueDateStr = emp.data_fim?.slice(0, 10) || null;
        }
    }

    // Cartão NIS com todas as retiradas pagas (remainingAmount === 0) não é marcado como vencido!
    const allCartaoPaid = isCartao && installments.length > 0 && unpaidInstallments.length === 0;
    const contractFinalOverdue =
        !isPaid && !allCartaoPaid && Boolean(emp.data_fim && emp.data_fim.slice(0, 10) < todayStr);
    const isOverdue = !isPaid && (contractFinalOverdue || overdueInstallmentsCount > 0);

    const overdueRef = earliestOverdueDate || (contractFinalOverdue ? emp.data_fim.slice(0, 10) : null);
    const daysOverdue = overdueRef ? Math.max(0, diffCalendarDays(overdueRef, todayStr)) : 0;

    return {
        status: isPaid ? 'pago' : isOverdue ? 'atrasado' : 'em_dia',
        isPaid,
        isOverdue,
        daysOverdue,
        overdueInstallmentsCount,
        paidInstallmentsCount: paidInstallments.length,
        totalInstallmentsCount: installments.length,
        totalContractAmount,
        paidAmount,
        remainingAmount,
        principalRestante,
        jurosPendentes,
        totalAmortizado,
        valorLiquidoEntregue,
        profitAmount,
        nextDueDateStr,
    };
}
