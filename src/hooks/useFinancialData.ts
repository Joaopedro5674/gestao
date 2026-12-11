"use client";

import { useMemo } from "react";
import { useApp } from "@/context/AppContext";
import {
    addDaysYmd,
    addMonthsYm,
    formatDateBR,
    formatLocalDateISO,
    formatMonthYearBR,
    getNowBRT,
    getSafeDueDateStr,
    toBRTYearMonth,
} from "@/utils/dateBrt";
import {
    calcularLucroParcelaCartao,
    calcularVencimentoParcela,
    getLoanStatusSummary,
} from "@/utils/loanEngine";
import { getPaidRentAmount, getRentPaymentStatus } from "@/utils/propertyEngine";
import { roundMoney } from "@/utils/formatters";

export interface RentalSpreadsheetRow {
    id: string;
    propertyId: string;
    propertyName: string;
    tenantName: string;
    monthRef: string;      // YYYY-MM
    monthLabel: string;
    dueDateStr: string;
    rentValue: number;
    expenses: number;
    netProfit: number;
    status: "Pago" | "Atrasado" | "Pendente" | "Somente Gasto";
    paidDate: string | null;
}

export interface ExpenseSpreadsheetRow {
    id: string;
    propertyId: string;
    propertyName: string;
    monthRef: string;
    monthLabel: string;
    category: string;
    description: string;
    amount: number;
}

export interface LoanSpreadsheetRow {
    id: string;
    clientName: string;
    modality: "Comum" | "Juros Antecipados" | "Juros Mensais" | "Cartão NIS";
    principal: number;
    amortized: number;
    rate: number;
    days: number;
    interest: number;
    total: number;
    paidAmount: number;
    remainingAmount: number;
    startDate: string;
    dueDate: string;
    status: "Recebido" | "Atrasado" | "Ativo";
    paidDate: string | null;
    dateReceived: string | null;
}

export interface CapitalSpreadsheetRow {
    id: string;
    bankName: string;
    productName: string;
    depositDate: string;
    cdiPct: number;
    principal: number;
    grossBalance: number;
    iofAmount: number;
    irAmount: number;
    netBalance: number;
    netYield: number;
    dailyYieldNet: number;
}

export interface CashflowWindow {
    days: 30 | 60 | 90;
    rentInflow: number;
    loanInflow: number;
    capitalYieldEstimate: number;
    totalProjected: number;
}

export function useFinancialData(selectedYm?: string) {
    const {
        imoveis,
        imoveisPagamentos,
        imoveisGastos,
        emprestimos,
        emprestimosMeses,
        emprestimosAmortizacoes,
        nisCalendar,
        capitalSummary,
        loading,
    } = useApp();

    const now = getNowBRT();
    const targetYm = selectedYm || now.yearMonth;
    const todayStr = now.dateStr;

    const dashboard = useMemo(() => {
        const imoveisMap = new Map(imoveis.map((i) => [i.id, i]));
        const emprestimosMap = new Map(emprestimos.map((e) => [e.id, e]));
        const activeProps = imoveis.filter((i) => i.ativo);

        // 1. Imóveis na competência targetYm (receita inclui pagos de qualquer imóvel no mês; expectativa só ativos)
        const monthPayments = imoveisPagamentos.filter(
            (p) => p.mes_referencia.slice(0, 7) === targetYm
        );
        const rentalRevenue = roundMoney(
            monthPayments
                .filter((p) => p.status === "pago")
                .reduce((acc, p) => {
                    const im = imoveisMap.get(p.imovel_id);
                    return acc + getPaidRentAmount(p, im);
                }, 0)
        );

        const rentalExpected = roundMoney(
            activeProps
                .filter((im) => !im.data_inicio_contrato || im.data_inicio_contrato.slice(0, 7) <= targetYm)
                .reduce((acc, im) => acc + (Number(im.valor_aluguel) || 0), 0)
        );

        const rentalExpenses = roundMoney(
            imoveisGastos
                .filter((g) => g.mes_ref.slice(0, 7) === targetYm)
                .reduce((acc, g) => acc + (Number(g.valor) || 0), 0)
        );

        const rentalNetProfit = roundMoney(rentalRevenue - rentalExpenses);

        // Contagem de aluguéis atrasados/pendentes incluindo imóveis ativos sem linha gerada no mês atual
        let overdueRentalsCount = 0;
        let pendingRentalsCount = 0;
        const paidOrTrackedCurrentIds = new Set<string>();

        for (const p of imoveisPagamentos) {
            const im = imoveisMap.get(p.imovel_id);
            if (!im || !im.ativo) continue;
            const ym = p.mes_referencia.slice(0, 7);
            if (ym === targetYm) paidOrTrackedCurrentIds.add(im.id);
            const { status } = getRentPaymentStatus(p, im.dia_pagamento, ym, todayStr);
            if (status === "atrasado") overdueRentalsCount += 1;
            else if (status === "pendente" && ym === targetYm) pendingRentalsCount += 1;
        }

        // Gera status sintético apenas para o mês atual ou futuro (evita contar "atrasados fantasmas" em meses antigos sem registro)
        const currentYmNow = todayStr.slice(0, 7);
        if (targetYm >= currentYmNow) {
            for (const im of activeProps) {
                if (paidOrTrackedCurrentIds.has(im.id)) continue;
                if (im.data_inicio_contrato && im.data_inicio_contrato.slice(0, 7) > targetYm) continue;
                const { status } = getRentPaymentStatus(undefined, im.dia_pagamento, targetYm, todayStr);
                if (status === "atrasado") overdueRentalsCount += 1;
                else if (status === "pendente") pendingRentalsCount += 1;
            }
        }

        // 2. Empréstimos — Lucro REAL de juros em targetYm
        // CORRIGIDO P0: Cartão NIS conta apenas a fração proporcional de LUCRO e ignora parcelas auto_quitado=true (perdoadas)!
        let monthlyInstallmentsProfit = 0;
        for (const m of emprestimosMeses) {
            if (!m.pago || m.auto_quitado) continue;
            const ym = m.pago_em ? toBRTYearMonth(m.pago_em) : m.mes_referencia.slice(0, 7);
            if (ym !== targetYm) continue;
            const emp = emprestimosMap.get(m.emprestimo_id);
            if (emp?.tipo === "cartao") {
                monthlyInstallmentsProfit += calcularLucroParcelaCartao(emp, Number(m.valor_juros) || 0).lucro;
            } else {
                monthlyInstallmentsProfit += Number(m.valor_juros) || 0;
            }
        }
        monthlyInstallmentsProfit = roundMoney(monthlyInstallmentsProfit);

        // Pagamento Único pós-fixado quitado no mês (fallback para data_fim se data_pagamento for null)
        const singleLoansInterestReceived = roundMoney(
            emprestimos
                .filter((e) => {
                    if (e.status !== "pago" || e.cobranca_mensal || e.juros_antecipados || e.tipo === "cartao") return false;
                    const ym = e.data_pagamento
                        ? toBRTYearMonth(e.data_pagamento)
                        : e.data_fim?.slice(0, 7) || null;
                    return ym === targetYm;
                })
                .reduce((acc, e) => acc + (Number(e.juros_total_contratado) || 0), 0)
        );

        // Juros Antecipados (descontados na hora): lucro garantido no mês da data_inicio!
        const upfrontLoansInterestReceived = roundMoney(
            emprestimos
                .filter((e) => {
                    if (e.tipo === "cartao" || !e.juros_antecipados) return false;
                    return e.data_inicio?.slice(0, 7) === targetYm;
                })
                .reduce((acc, e) => acc + (Number(e.juros_total_contratado) || 0), 0)
        );

        const totalLoanInterestReceived = roundMoney(
            monthlyInstallmentsProfit + singleLoansInterestReceived + upfrontLoansInterestReceived
        );

        const activeLoans = emprestimos.filter((e) => e.status === "ativo");
        let activeLoansPrincipal = 0;
        let activeLoansExpectedProfit = 0;
        let activeLoansTotalRemaining = 0;
        let overdueLoansCount = 0;

        for (const e of activeLoans) {
            const s = getLoanStatusSummary(e, emprestimosMeses, nisCalendar, todayStr, emprestimosAmortizacoes);
            // Usa principalRestante real (desconta amortizações parciais e principal já recuperado do Cartão NIS!)
            activeLoansPrincipal += s.principalRestante;
            activeLoansExpectedProfit += s.profitAmount;
            activeLoansTotalRemaining += s.remainingAmount;
            if (s.isOverdue) overdueLoansCount += 1;
        }

        activeLoansPrincipal = roundMoney(activeLoansPrincipal);
        activeLoansExpectedProfit = roundMoney(activeLoansExpectedProfit);
        activeLoansTotalRemaining = roundMoney(activeLoansTotalRemaining);

        // 3. Capital & Investimentos
        const capitalNetBalance = capitalSummary?.total_net_balance ?? 0;
        const capitalDailyYieldNet = capitalSummary?.total_daily_yield_net ?? 0;
        const capitalMonthlyYieldNet = capitalSummary?.total_monthly_yield_net ?? 0;
        const capitalAccumulatedYieldNet = capitalSummary?.total_accumulated_yield_net ?? 0;

        // 4. Patrimônio Imobiliário (opcional — soma valor_mercado dos imóveis que tiverem informado)
        const realEstateMarketValue = roundMoney(
            imoveis.reduce((acc, im) => acc + (Number(im.valor_mercado) || 0), 0)
        );

        // 5. Consolidados
        const operationalNetProfit = roundMoney(rentalNetProfit + totalLoanInterestReceived);
        const totalPatrimony = roundMoney(capitalNetBalance + activeLoansPrincipal);

        // 6. Projeção de Fluxo de Caixa (30 / 60 / 90 dias)
        const computeWindow = (days: 30 | 60 | 90): CashflowWindow => {
            const endLimit = addDaysYmd(todayStr, days);
            let rentInflow = 0;
            let loanInflow = 0;

            // Aluguéis esperados dentro da janela
            const monthsToCheck = [now.yearMonth, addMonthsYm(now.yearMonth, 1), addMonthsYm(now.yearMonth, 2), addMonthsYm(now.yearMonth, 3)];
            const paidPairs = new Set(
                imoveisPagamentos
                    .filter((p) => p.status === "pago")
                    .map((p) => `${p.imovel_id}|${p.mes_referencia.slice(0, 7)}`)
            );
            for (const im of activeProps) {
                for (const ym of monthsToCheck) {
                    if (paidPairs.has(`${im.id}|${ym}`)) continue;
                    if (im.data_inicio_contrato && im.data_inicio_contrato.slice(0, 7) > ym) continue;
                    const [y, m] = ym.split("-").map(Number);
                    const due = getSafeDueDateStr(y, m, im.dia_pagamento || 10);
                    if (due >= todayStr && due <= endLimit) {
                        rentInflow += Number(im.valor_aluguel) || 0;
                    }
                }
            }

            // Parcelas e quitações de empréstimos ativos dentro da janela
            for (const e of activeLoans) {
                const s = getLoanStatusSummary(e, emprestimosMeses, nisCalendar, todayStr, emprestimosAmortizacoes);
                const unpaid = emprestimosMeses.filter((m) => m.emprestimo_id === e.id && !m.pago);
                for (const m of unpaid) {
                    const dueStr = formatLocalDateISO(
                        calcularVencimentoParcela(e, m.mes_referencia, nisCalendar, m.data_vencimento)
                    );
                    if (dueStr >= todayStr && dueStr <= endLimit) {
                        loanInflow += Number(m.valor_juros) || 0;
                    }
                }
                if (e.tipo !== "cartao" && e.data_fim) {
                    const endDate = e.data_fim.slice(0, 10);
                    if (endDate >= todayStr && endDate <= endLimit) {
                        loanInflow += e.cobranca_mensal || e.juros_antecipados
                            ? s.principalRestante
                            : s.remainingAmount;
                    }
                }
            }

            // Estimativa conservadora de rendimento líquido do Capital (dias úteis ≈ days * 21/30)
            const estBizDays = Math.round((days * 21) / 30);
            const cdiAnnual = capitalSummary?.cdi_annual_rate ?? 13.65;
            const weightedPct = capitalSummary?.weighted_cdi_pct ?? 100;
            const approxDailyNetRate = ((Math.pow(1 + cdiAnnual / 100, 1 / 252) - 1) * (weightedPct / 100)) * 0.8;
            const capitalYieldEstimate =
                capitalDailyYieldNet > 0
                    ? roundMoney(capitalDailyYieldNet * estBizDays)
                    : roundMoney(capitalNetBalance * approxDailyNetRate * estBizDays);

            rentInflow = roundMoney(rentInflow);
            loanInflow = roundMoney(loanInflow);
            return {
                days,
                rentInflow,
                loanInflow,
                capitalYieldEstimate,
                totalProjected: roundMoney(rentInflow + loanInflow + capitalYieldEstimate),
            };
        };

        const cashflowProjection: CashflowWindow[] = [
            computeWindow(30),
            computeWindow(60),
            computeWindow(90),
        ];

        return {
            targetYm,
            rentalRevenue,
            rentalExpected,
            rentalExpenses,
            rentalNetProfit,
            overdueRentalsCount,
            pendingRentalsCount,
            activePropertiesCount: activeProps.length,

            totalLoanInterestReceived,
            upfrontLoansInterestReceived,
            activeLoansCount: activeLoans.length,
            activeLoansPrincipal,
            activeLoansExpectedProfit,
            activeLoansTotalRemaining,
            overdueLoansCount,

            capitalNetBalance,
            capitalDailyYieldNet,
            capitalMonthlyYieldNet,
            capitalAccumulatedYieldNet,
            realEstateMarketValue,

            operationalNetProfit,
            totalPatrimony,
            cashflowProjection,
        };
    }, [
        imoveis,
        imoveisPagamentos,
        imoveisGastos,
        emprestimos,
        emprestimosMeses,
        emprestimosAmortizacoes,
        nisCalendar,
        capitalSummary,
        targetYm,
        todayStr,
        now.yearMonth,
    ]);

    const spreadsheet = useMemo(() => {
        const imoveisMap = new Map(imoveis.map((i) => [i.id, i]));

        const paymentMap = new Map<string, typeof imoveisPagamentos[number]>();
        for (const p of imoveisPagamentos) {
            const key = `${p.imovel_id}|${p.mes_referencia.slice(0, 7)}`;
            const existing = paymentMap.get(key);
            if (!existing || (p.status === "pago" && existing.status !== "pago")) {
                paymentMap.set(key, p);
            }
        }

        const expensesByKey = new Map<string, number>();
        for (const g of imoveisGastos) {
            const key = `${g.imovel_id}|${g.mes_ref.slice(0, 7)}`;
            expensesByKey.set(key, roundMoney((expensesByKey.get(key) || 0) + (Number(g.valor) || 0)));
        }

        const pairKeys = new Set<string>([...paymentMap.keys(), ...expensesByKey.keys()]);

        const rentals: RentalSpreadsheetRow[] = [];
        for (const key of pairKeys) {
            const [imovelId, ym] = key.split("|");
            const im = imoveisMap.get(imovelId);
            if (!im) continue;

            const payment = paymentMap.get(key);
            const expenses = expensesByKey.get(key) || 0;

            // CORRIGIDO P1: mês que só tem gasto (reforma/vacância sem linha de aluguel) não vira "Atrasado" fantasma!
            if (!payment) {
                rentals.push({
                    id: `${imovelId}-${ym}`,
                    propertyId: imovelId,
                    propertyName: im.nome,
                    tenantName: im.cliente_nome || "—",
                    monthRef: ym,
                    monthLabel: formatMonthYearBR(ym),
                    dueDateStr: `${ym}-01`,
                    rentValue: 0,
                    expenses,
                    netProfit: roundMoney(-expenses),
                    status: "Somente Gasto",
                    paidDate: null,
                });
                continue;
            }

            const check = getRentPaymentStatus(payment, im.dia_pagamento, ym, todayStr);
            const isPaid = check.status === "pago";
            const rentValue = isPaid ? getPaidRentAmount(payment, im) : roundMoney(Number(im.valor_aluguel));
            const netProfit = roundMoney((isPaid ? rentValue : 0) - expenses);

            rentals.push({
                id: `${imovelId}-${ym}`,
                propertyId: imovelId,
                propertyName: im.nome,
                tenantName: im.cliente_nome || "—",
                monthRef: ym,
                monthLabel: formatMonthYearBR(ym),
                dueDateStr: check.dueDateStr,
                rentValue,
                expenses,
                netProfit,
                status: isPaid ? "Pago" : check.status === "atrasado" ? "Atrasado" : "Pendente",
                paidDate: payment.pago_em ? formatDateBR(payment.pago_em) : null,
            });
        }

        rentals.sort((a, b) => b.monthRef.localeCompare(a.monthRef) || a.propertyName.localeCompare(b.propertyName));

        const expenses: ExpenseSpreadsheetRow[] = imoveisGastos
            .map((g) => {
                const im = imoveisMap.get(g.imovel_id);
                const ym = g.mes_ref.slice(0, 7);
                return {
                    id: g.id,
                    propertyId: g.imovel_id,
                    propertyName: im?.nome || "Imóvel",
                    monthRef: ym,
                    monthLabel: formatMonthYearBR(ym),
                    category: g.categoria || "Manutenção",
                    description: g.descricao,
                    amount: roundMoney(Number(g.valor) || 0),
                };
            })
            .sort((a, b) => b.monthRef.localeCompare(a.monthRef) || a.propertyName.localeCompare(b.propertyName));

        const loans: LoanSpreadsheetRow[] = emprestimos.map((e) => {
            const summary = getLoanStatusSummary(e, emprestimosMeses, nisCalendar, todayStr, emprestimosAmortizacoes);
            const paidFormatted = e.data_pagamento ? formatDateBR(e.data_pagamento) : null;
            return {
                id: e.id,
                clientName: e.cliente_nome,
                modality:
                    e.tipo === "cartao"
                        ? "Cartão NIS"
                        : e.juros_antecipados
                            ? "Juros Antecipados"
                            : e.cobranca_mensal
                                ? "Juros Mensais"
                                : "Comum",
                principal: roundMoney(Number(e.valor_emprestado)),
                amortized: summary.totalAmortizado,
                rate: roundMoney(Number(e.juros_mensal)),
                days: Number(e.dias_contratados) || 0,
                interest: summary.profitAmount,
                total: summary.totalContractAmount,
                paidAmount: summary.paidAmount,
                remainingAmount: summary.remainingAmount,
                startDate: formatDateBR(e.data_inicio),
                dueDate: formatDateBR(e.data_fim),
                status: summary.isPaid ? "Recebido" : summary.isOverdue ? "Atrasado" : "Ativo",
                paidDate: paidFormatted,
                dateReceived: paidFormatted,
            };
        });

        const capital: CapitalSpreadsheetRow[] = (capitalSummary?.lots || []).map((l) => ({
            id: l.lot_id,
            bankName: l.bank_name,
            productName: l.product_name,
            depositDate: formatDateBR(l.deposit_date),
            cdiPct: l.cdi_multiplier_pct,
            principal: l.effective_principal,
            grossBalance: l.gross_balance,
            iofAmount: l.iof_amount,
            irAmount: l.ir_amount,
            netBalance: l.net_balance,
            netYield: l.total_net_yield,
            dailyYieldNet: l.daily_yield_net,
        }));

        const loanMonths = emprestimos
            .map((e) => e.data_inicio?.slice(0, 7))
            .filter((ym): ym is string => Boolean(ym && /^\d{4}-\d{2}$/.test(ym)));

        const availableMonths = Array.from(
            new Set([now.yearMonth, ...rentals.map((r) => r.monthRef), ...loanMonths])
        ).sort((a, b) => b.localeCompare(a));

        return {
            rentals,
            expenses,
            loans,
            capital,
            availableMonths,
        };
    }, [
        imoveis,
        imoveisPagamentos,
        imoveisGastos,
        emprestimos,
        emprestimosMeses,
        emprestimosAmortizacoes,
        nisCalendar,
        capitalSummary,
        todayStr,
        now.yearMonth,
    ]);

    return {
        loading,
        dashboard,
        spreadsheet,
    };
}
