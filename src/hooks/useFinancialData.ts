"use client";

import { useMemo } from "react";
import { useApp } from "@/context/AppContext";
import { formatDateBR, formatMonthYearBR, getNowBRT } from "@/utils/dateBrt";
import { getLoanStatusSummary } from "@/utils/loanEngine";
import { getRentPaymentStatus } from "@/utils/propertyEngine";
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
    status: "Pago" | "Atrasado" | "Pendente";
    paidDate: string | null;
}

export interface LoanSpreadsheetRow {
    id: string;
    clientName: string;
    modality: "Comum" | "Juros Mensais" | "Cartão NIS";
    principal: number;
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
    /** Alias de compatibilidade */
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

export function useFinancialData(selectedYm?: string) {
    const {
        imoveis,
        imoveisPagamentos,
        imoveisGastos,
        emprestimos,
        emprestimosMeses,
        nisCalendar,
        capitalSummary,
        loading,
    } = useApp();

    const now = getNowBRT();
    const targetYm = selectedYm || now.yearMonth;
    const todayStr = now.dateStr;

    const dashboard = useMemo(() => {
        const activeProps = imoveis.filter((i) => i.ativo);

        // 1. Imóveis na competência targetYm
        const monthPayments = imoveisPagamentos.filter(
            (p) => p.mes_referencia.slice(0, 7) === targetYm
        );
        const rentalRevenue = roundMoney(
            monthPayments
                .filter((p) => p.status === "pago")
                .reduce((acc, p) => {
                    const im = imoveis.find((i) => i.id === p.imovel_id);
                    const val = Number(p.valor) > 0 ? Number(p.valor) : Number(im?.valor_aluguel || 0);
                    return acc + val;
                }, 0)
        );

        const rentalExpected = roundMoney(
            activeProps.reduce((acc, im) => acc + (Number(im.valor_aluguel) || 0), 0)
        );

        const rentalExpenses = roundMoney(
            imoveisGastos
                .filter((g) => g.mes_ref.slice(0, 7) === targetYm)
                .reduce((acc, g) => acc + (Number(g.valor) || 0), 0)
        );

        const rentalNetProfit = roundMoney(rentalRevenue - rentalExpenses);

        let overdueRentalsCount = 0;
        let pendingRentalsCount = 0;
        for (const p of imoveisPagamentos) {
            const im = imoveis.find((i) => i.id === p.imovel_id);
            if (!im || !im.ativo) continue;
            const { status } = getRentPaymentStatus(p, im.dia_pagamento, p.mes_referencia, todayStr);
            if (status === "atrasado") overdueRentalsCount += 1;
            else if (status === "pendente" && p.mes_referencia.slice(0, 7) === targetYm) pendingRentalsCount += 1;
        }

        // 2. Empréstimos — Juros recebidos em targetYm (parcelas mensais pagas + comuns quitados sem dupla contagem!)
        const monthlyInstallmentsReceived = roundMoney(
            emprestimosMeses
                .filter((m) => {
                    if (!m.pago) return false;
                    if (m.pago_em) {
                        const dt = new Date(m.pago_em);
                        const ym = new Intl.DateTimeFormat("en-CA", {
                            timeZone: "America/Sao_Paulo",
                            year: "numeric",
                            month: "2-digit",
                        }).format(dt);
                        return ym === targetYm;
                    }
                    return m.mes_referencia.slice(0, 7) === targetYm;
                })
                .reduce((acc, m) => acc + (Number(m.valor_juros) || 0), 0)
        );

        const singleLoansInterestReceived = roundMoney(
            emprestimos
                .filter((e) => {
                    if (e.status !== "pago" || e.cobranca_mensal || e.tipo === "cartao") return false;
                    if (!e.data_pagamento) return false;
                    const dt = new Date(e.data_pagamento);
                    const ym = new Intl.DateTimeFormat("en-CA", {
                        timeZone: "America/Sao_Paulo",
                        year: "numeric",
                        month: "2-digit",
                    }).format(dt);
                    return ym === targetYm;
                })
                .reduce((acc, e) => acc + (Number(e.juros_total_contratado) || 0), 0)
        );

        const totalLoanInterestReceived = roundMoney(
            monthlyInstallmentsReceived + singleLoansInterestReceived
        );

        const activeLoans = emprestimos.filter((e) => e.status === "ativo");
        const activeLoansPrincipal = roundMoney(
            activeLoans.reduce((acc, e) => acc + (Number(e.valor_emprestado) || 0), 0)
        );
        const activeLoansExpectedProfit = roundMoney(
            activeLoans.reduce((acc, e) => {
                const s = getLoanStatusSummary(e, emprestimosMeses, nisCalendar, todayStr);
                return acc + s.profitAmount;
            }, 0)
        );
        const overdueLoansCount = activeLoans.filter(
            (e) => getLoanStatusSummary(e, emprestimosMeses, nisCalendar, todayStr).isOverdue
        ).length;

        // 3. Capital & Investimentos
        const capitalNetBalance = capitalSummary?.total_net_balance ?? 0;
        const capitalDailyYieldNet = capitalSummary?.total_daily_yield_net ?? 0;
        const capitalAccumulatedYieldNet = capitalSummary?.total_accumulated_yield_net ?? 0;

        // 4. Consolidados
        const operationalNetProfit = roundMoney(rentalNetProfit + totalLoanInterestReceived);
        const totalPatrimony = roundMoney(capitalNetBalance + activeLoansPrincipal);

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
            activeLoansCount: activeLoans.length,
            activeLoansPrincipal,
            activeLoansExpectedProfit,
            overdueLoansCount,

            capitalNetBalance,
            capitalDailyYieldNet,
            capitalAccumulatedYieldNet,

            operationalNetProfit,
            totalPatrimony,
        };
    }, [imoveis, imoveisPagamentos, imoveisGastos, emprestimos, emprestimosMeses, nisCalendar, capitalSummary, targetYm, todayStr]);

    const spreadsheet = useMemo(() => {
        // Aluguéis: gera linhas APENAS para registros reais (pagamentos ou gastos existentes) — sem produto cartesiano fantasma!
        const pairKeys = new Set<string>();
        for (const p of imoveisPagamentos) {
            pairKeys.add(`${p.imovel_id}|${p.mes_referencia.slice(0, 7)}`);
        }
        for (const g of imoveisGastos) {
            pairKeys.add(`${g.imovel_id}|${g.mes_ref.slice(0, 7)}`);
        }

        const rentals: RentalSpreadsheetRow[] = [];
        for (const key of pairKeys) {
            const [imovelId, ym] = key.split("|");
            const im = imoveis.find((i) => i.id === imovelId);
            if (!im) continue;

            const payment = imoveisPagamentos.find(
                (p) => p.imovel_id === imovelId && p.mes_referencia.slice(0, 7) === ym
            );
            const expenses = roundMoney(
                imoveisGastos
                    .filter((g) => g.imovel_id === imovelId && g.mes_ref.slice(0, 7) === ym)
                    .reduce((acc, g) => acc + (Number(g.valor) || 0), 0)
            );

            const check = getRentPaymentStatus(payment, im.dia_pagamento, ym, todayStr);
            const isPaid = check.status === "pago";
            const rentValue = isPaid
                ? roundMoney(Number(payment?.valor || im.valor_aluguel))
                : roundMoney(Number(im.valor_aluguel));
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
                paidDate: payment?.pago_em ? formatDateBR(payment.pago_em) : null,
            });
        }

        rentals.sort((a, b) => b.monthRef.localeCompare(a.monthRef) || a.propertyName.localeCompare(b.propertyName));

        // Empréstimos: usa motor unificado com status Atrasado real e datas sem shift UTC
        const loans: LoanSpreadsheetRow[] = emprestimos.map((e) => {
            const summary = getLoanStatusSummary(e, emprestimosMeses, nisCalendar, todayStr);
            const paidFormatted = e.data_pagamento ? formatDateBR(e.data_pagamento) : null;
            return {
                id: e.id,
                clientName: e.cliente_nome,
                modality: e.tipo === "cartao" ? "Cartão NIS" : e.cobranca_mensal ? "Juros Mensais" : "Comum",
                principal: roundMoney(Number(e.valor_emprestado)),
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

        // Capital: lotes ativos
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

        const availableMonths = Array.from(
            new Set([
                now.yearMonth,
                ...rentals.map((r) => r.monthRef),
            ])
        ).sort((a, b) => b.localeCompare(a));

        return {
            rentals,
            loans,
            capital,
            availableMonths,
        };
    }, [imoveis, imoveisPagamentos, imoveisGastos, emprestimos, emprestimosMeses, nisCalendar, capitalSummary, todayStr, now.yearMonth]);

    return {
        loading,
        dashboard,
        spreadsheet,
    };
}
