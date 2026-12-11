"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
    Building2,
    Banknote,
    Landmark,
    AlertTriangle,
    ArrowUpRight,
    FileSpreadsheet,
    Download,
    RefreshCw,
    Eye,
    EyeOff,
    ChevronLeft,
    ChevronRight,
    Clock,
    Terminal,
    TrendingUp,
    CheckCircle2,
    Sparkles,
    MessageCircle,
    CalendarClock,
} from "lucide-react";
import { useApp } from "@/context/AppContext";
import { useFinancialData } from "@/hooks/useFinancialData";
import { supabase } from "@/lib/supabaseClient";
import { authFetch } from "@/lib/authFetch";
import { useToast } from "@/components/ToastProvider";
import SystemStatus from "@/components/SystemStatus";
import SystemHealthModal, { HealthCheckData } from "@/components/SystemHealthModal";
import LogViewer from "@/components/LogViewer";
import {
    addMonthsYm,
    diffCalendarDays,
    formatDateBR,
    formatLocalDateISO,
    formatMonthYearBR,
    getNowBRT,
} from "@/utils/dateBrt";
import { formatBRL, getWhatsAppUrl } from "@/utils/formatters";
import { calcularVencimentoParcela, getLoanStatusSummary } from "@/utils/loanEngine";
import { getRentPaymentStatus } from "@/utils/propertyEngine";

interface SmartAlert {
    id: string;
    severity: "danger" | "warning" | "info";
    category: "Imóvel" | "Empréstimo" | "Capital";
    title: string;
    subtitle: string;
    amount?: number;
    href: string;
    sortScore: number;
    whatsappUrl?: string | null;
    quickAction?: {
        label: string;
        run: () => Promise<void>;
    };
}

export default function DashboardPage() {
    const {
        imoveis,
        imoveisPagamentos,
        emprestimos,
        emprestimosMeses,
        emprestimosAmortizacoes,
        nisCalendar,
        capitalSummary,
        loading,
        syncStatus,
        hideValues,
        toggleHideValues,
        refreshData,
        receberPagamento,
        pagarParcelaJuros,
    } = useApp();
    const { showToast } = useToast();

    const [clock, setClock] = useState(() => getNowBRT());
    const [selectedYm, setSelectedYm] = useState(() => getNowBRT().yearMonth);
    const [alertFilter, setAlertFilter] = useState<"all" | "danger" | "upcoming">("all");
    const [showAllAlerts, setShowAllAlerts] = useState(false);
    const [busyAlertId, setBusyAlertId] = useState<string | null>(null);

    const [healthOpen, setHealthOpen] = useState(false);
    const [healthLoading, setHealthLoading] = useState(false);
    const [runningMaintenance, setRunningMaintenance] = useState(false);
    const [healthData, setHealthData] = useState<HealthCheckData | null>(null);
    const [logsOpen, setLogsOpen] = useState(false);

    useEffect(() => {
        const interval = setInterval(() => setClock(getNowBRT()), 60000);
        return () => clearInterval(interval);
    }, []);

    const { dashboard, spreadsheet } = useFinancialData(selectedYm);

    const openHealthCheck = async (overrideCdi?: number | null) => {
        setHealthOpen(true);
        setHealthLoading(true);
        const freshNow = getNowBRT();
        try {
            const [pingRes, cronRes] = await Promise.all([
                supabase.from("imoveis").select("id").limit(1),
                supabase
                    .from("cron_logs")
                    .select("executed_at, status, message")
                    .order("executed_at", { ascending: false })
                    .limit(1)
                    .maybeSingle(),
            ]);

            setHealthData({
                dbConnected: !pingRes.error,
                lastCronAt: cronRes.data?.executed_at || null,
                lastCronStatus: cronRes.data?.status || null,
                lastCronMessage: cronRes.data?.message || null,
                cdiRate: overrideCdi ?? capitalSummary?.cdi_annual_rate ?? null,
                checkedAt: `${formatDateBR(freshNow.dateStr)} ${freshNow.timeStr}`,
            });
        } catch {
            setHealthData({
                dbConnected: false,
                lastCronAt: null,
                lastCronStatus: "error",
                checkedAt: `${formatDateBR(freshNow.dateStr)} ${freshNow.timeStr}`,
            });
        } finally {
            setHealthLoading(false);
        }
    };

    const handleRunMaintenance = async () => {
        setRunningMaintenance(true);
        try {
            const res = await authFetch("/api/cron/keep-alive?type=manual");
            if (!res.ok) throw new Error("Falha ao rodar manutenção");
            const payload = await res.json().catch(() => ({}));
            if (typeof window !== "undefined") {
                window.dispatchEvent(new CustomEvent("gestao:cron-updated"));
            }
            showToast("Manutenção e snapshots atualizados!", "success");
            await refreshData();
            await openHealthCheck(payload.cdi_rate ?? null);
        } catch {
            showToast("Não foi possível executar a manutenção agora.", "error");
        } finally {
            setRunningMaintenance(false);
        }
    };

    // Central de Alertas Inteligentes (com ações de 1 clique + WhatsApp + IOF & IR)
    const alerts = useMemo<SmartAlert[]>(() => {
        const list: SmartAlert[] = [];
        const todayStr = clock.dateStr;
        const currentYm = clock.yearMonth;
        const imoveisMap = new Map(imoveis.map((i) => [i.id, i]));
        const trackedCurrentPropIds = new Set<string>();

        // 1. Aluguéis registrados não pagos
        for (const p of imoveisPagamentos) {
            if (p.mes_referencia.slice(0, 7) === currentYm) trackedCurrentPropIds.add(p.imovel_id);
            if (p.status === "pago") continue;
            const im = imoveisMap.get(p.imovel_id);
            if (!im || !im.ativo) continue;

            const { dueDateStr } = getRentPaymentStatus(p, im.dia_pagamento, p.mes_referencia, todayStr);
            const diff = diffCalendarDays(todayStr, dueDateStr);
            const val = Number(im.valor_aluguel);

            if (diff < 0 || diff <= 5) {
                const msg =
                    diff < 0
                        ? `Olá ${im.cliente_nome || ""}, tudo bem? Lembrete do aluguel de ${im.nome} (${formatMonthYearBR(p.mes_referencia)}), vencido em ${formatDateBR(dueDateStr)} no valor de ${formatBRL(val)}.`
                        : `Olá ${im.cliente_nome || ""}, tudo bem? Lembrete do aluguel de ${im.nome} (${formatMonthYearBR(p.mes_referencia)}), com vencimento em ${formatDateBR(dueDateStr)} no valor de ${formatBRL(val)}.`;

                list.push({
                    id: `rent-${p.id}`,
                    severity: diff < 0 ? "danger" : "warning",
                    category: "Imóvel",
                    title:
                        diff < 0
                            ? `${im.nome} — Atrasado há ${Math.abs(diff)} dia(s)`
                            : diff === 0
                                ? `${im.nome} — Vence HOJE`
                                : `${im.nome} — Vence em ${diff} dia(s)`,
                    subtitle: `${im.cliente_nome || "Inquilino"} · Ref. ${formatMonthYearBR(p.mes_referencia)} (Venc. ${formatDateBR(dueDateStr)})`,
                    amount: val,
                    href: `/properties/${im.id}`,
                    sortScore: diff,
                    whatsappUrl: getWhatsAppUrl(im.telefone, msg),
                    quickAction: {
                        label: "Receber",
                        run: () => receberPagamento(im.id, p.mes_referencia, { valor: val }),
                    },
                });
            }
        }

        // 1b. Imóveis ativos que ainda não têm linha no mês atual mas já venceram ou vencem em <= 5d
        for (const im of imoveis) {
            if (!im.ativo || trackedCurrentPropIds.has(im.id)) continue;
            if (im.data_inicio_contrato && im.data_inicio_contrato.slice(0, 7) > currentYm) continue;
            const { dueDateStr } = getRentPaymentStatus(undefined, im.dia_pagamento, currentYm, todayStr);
            const diff = diffCalendarDays(todayStr, dueDateStr);
            if (diff < 0 || diff <= 5) {
                const val = Number(im.valor_aluguel);
                list.push({
                    id: `rent-auto-${im.id}-${currentYm}`,
                    severity: diff < 0 ? "danger" : "warning",
                    category: "Imóvel",
                    title:
                        diff < 0
                            ? `${im.nome} — Atrasado há ${Math.abs(diff)} dia(s)`
                            : diff === 0
                                ? `${im.nome} — Vence HOJE`
                                : `${im.nome} — Vence em ${diff} dia(s)`,
                    subtitle: `${im.cliente_nome || "Inquilino"} · Ref. ${formatMonthYearBR(currentYm)} (Venc. ${formatDateBR(dueDateStr)})`,
                    amount: val,
                    href: `/properties/${im.id}`,
                    sortScore: diff,
                    whatsappUrl: getWhatsAppUrl(im.telefone, `Olá ${im.cliente_nome || ""}, lembrete do aluguel de ${im.nome} (${formatBRL(val)}).`),
                    quickAction: {
                        label: "Receber",
                        run: () => receberPagamento(im.id, currentYm, { valor: val }),
                    },
                });
            }
        }

        // 2. Parcelas mensais / retiradas NIS de empréstimos ativos
        const emprestimosMap = new Map(emprestimos.map((e) => [e.id, e]));
        for (const m of emprestimosMeses) {
            if (m.pago) continue;
            const emp = emprestimosMap.get(m.emprestimo_id);
            if (!emp || emp.status !== "ativo") continue;

            const dueStr = formatLocalDateISO(
                calcularVencimentoParcela(emp, m.mes_referencia, nisCalendar, m.data_vencimento)
            );
            const diff = diffCalendarDays(todayStr, dueStr);
            const labelTipo = emp.tipo === "cartao" ? "Retirada NIS" : "Juros Mensal";
            const val = Number(m.valor_juros);

            if (diff < 0 || diff <= 5) {
                const msg = `Olá ${emp.cliente_nome}, lembrete da parcela de ${formatMonthYearBR(m.mes_referencia)} (${formatBRL(val)}) com vencimento em ${formatDateBR(dueStr)}.`;
                list.push({
                    id: `loan-m-${m.id}`,
                    severity: diff < 0 ? "danger" : "warning",
                    category: "Empréstimo",
                    title:
                        diff < 0
                            ? `${emp.cliente_nome} — ${labelTipo} atrasada (${Math.abs(diff)}d)`
                            : diff === 0
                                ? `${emp.cliente_nome} — ${labelTipo} HOJE`
                                : `${emp.cliente_nome} — ${labelTipo} em ${diff}d`,
                    subtitle: `Ref. ${formatMonthYearBR(m.mes_referencia)} · Venc. ${formatDateBR(dueStr)}`,
                    amount: val,
                    href: `/loans/${emp.id}`,
                    sortScore: diff,
                    whatsappUrl: getWhatsAppUrl(emp.telefone, msg),
                    quickAction: {
                        label: "Receber",
                        run: () => pagarParcelaJuros(m.id),
                    },
                });
            }
        }

        // 3. Vencimento final de empréstimos comuns (usa saldo real após amortizações/juros antecipados!)
        for (const emp of emprestimos) {
            if (emp.status !== "ativo" || emp.tipo === "cartao" || !emp.data_fim) continue;
            const dueStr = emp.data_fim.slice(0, 10);
            const diff = diffCalendarDays(todayStr, dueStr);
            if (diff > 5) continue;

            const summary = getLoanStatusSummary(emp, emprestimosMeses, nisCalendar, todayStr, emprestimosAmortizacoes);
            const valor = emp.cobranca_mensal || emp.juros_antecipados
                ? summary.principalRestante
                : summary.remainingAmount;

            list.push({
                id: `loan-end-${emp.id}`,
                severity: diff < 0 ? "danger" : "warning",
                category: "Empréstimo",
                title:
                    diff < 0
                        ? `${emp.cliente_nome} — Contrato vencido há ${Math.abs(diff)}d`
                        : diff === 0
                            ? `${emp.cliente_nome} — Quitação HOJE`
                            : `${emp.cliente_nome} — Quitação em ${diff}d`,
                subtitle: `Vencimento final em ${formatDateBR(dueStr)}${emp.juros_antecipados ? " · Juros Antecipados" : ""}`,
                amount: valor,
                href: `/loans/${emp.id}`,
                sortScore: diff,
                whatsappUrl: getWhatsAppUrl(
                    emp.telefone,
                    `Olá ${emp.cliente_nome}, lembrete do vencimento final do contrato em ${formatDateBR(dueStr)} (${formatBRL(valor)}).`
                ),
            });
        }

        // 4. Alertas inteligentes de Capital (IOF zerando <= 5d e queda de faixa IR <= 7d)
        for (const lot of capitalSummary?.lots || []) {
            if (!lot.iof_exempt && lot.days_until_iof_free > 0 && lot.days_until_iof_free <= 5) {
                list.push({
                    id: `cap-iof-${lot.lot_id}`,
                    severity: "info",
                    category: "Capital",
                    title: `${lot.bank_name} (${lot.product_name}) zera IOF em ${lot.days_until_iof_free} dia(s)`,
                    subtitle: `Aporte de ${formatDateBR(lot.deposit_date)} · IOF atual ${lot.iof_rate_pct}%`,
                    amount: lot.net_balance,
                    href: "/capital",
                    sortScore: 100 + lot.days_until_iof_free,
                });
            }
            if (
                lot.days_until_next_ir_drop !== null &&
                lot.days_until_next_ir_drop !== undefined &&
                lot.days_until_next_ir_drop > 0 &&
                lot.days_until_next_ir_drop <= 7
            ) {
                list.push({
                    id: `cap-ir-${lot.lot_id}`,
                    severity: "info",
                    category: "Capital",
                    title: `${lot.bank_name} (${lot.product_name}) cai IR para ${lot.next_ir_rate_pct}% em ${lot.days_until_next_ir_drop}d`,
                    subtitle: `Aporte de ${formatDateBR(lot.deposit_date)} · Alíquota atual ${lot.ir_rate_pct}%`,
                    amount: lot.net_balance,
                    href: "/capital",
                    sortScore: 120 + lot.days_until_next_ir_drop,
                });
            }
            if (
                lot.maturity_date &&
                lot.days_until_maturity !== null &&
                lot.days_until_maturity !== undefined &&
                lot.days_until_maturity <= 15
            ) {
                list.push({
                    id: `cap-mat-${lot.lot_id}`,
                    severity: lot.days_until_maturity <= 0 ? "danger" : "warning",
                    category: "Capital",
                    title:
                        lot.days_until_maturity <= 0
                            ? `${lot.bank_name} (${lot.product_name}) — Lote venceu em ${formatDateBR(lot.maturity_date)}`
                            : `${lot.bank_name} (${lot.product_name}) — RDB vence em ${lot.days_until_maturity}d`,
                    subtitle: `Aporte ${formatDateBR(lot.deposit_date)} · Reaplicar no Capital para reiniciar ciclo`,
                    amount: lot.net_balance,
                    href: "/capital",
                    sortScore: lot.days_until_maturity <= 0 ? -5 : 50 + lot.days_until_maturity,
                });
            }
        }

        return list.sort((a, b) => a.sortScore - b.sortScore);
    }, [
        imoveis,
        imoveisPagamentos,
        emprestimos,
        emprestimosMeses,
        emprestimosAmortizacoes,
        nisCalendar,
        capitalSummary,
        clock.dateStr,
        clock.yearMonth,
        receberPagamento,
        pagarParcelaJuros,
    ]);

    const visibleAlerts = useMemo(() => {
        if (alertFilter === "danger") return alerts.filter((a) => a.severity === "danger");
        if (alertFilter === "upcoming") return alerts.filter((a) => a.severity !== "danger");
        return alerts;
    }, [alerts, alertFilter]);

    const handleQuickAction = async (alert: SmartAlert) => {
        if (!alert.quickAction || busyAlertId) return;
        setBusyAlertId(alert.id);
        try {
            await alert.quickAction.run();
        } catch {
            // Toast já exibido pelo AppContext
        } finally {
            setBusyAlertId(null);
        }
    };

    const handleExportAllExcel = async () => {
        try {
            const { exportToExcel } = await import("@/utils/exportUtils");
            exportToExcel(
                [
                    {
                        name: "Aluguéis",
                        headers: ["Imóvel", "Inquilino", "Competência", "Aluguel (R$)", "Gastos (R$)", "Lucro Líquido (R$)", "Status", "Recebido Em"],
                        data: spreadsheet.rentals.map((r) => ({
                            Imóvel: r.propertyName,
                            Inquilino: r.tenantName,
                            Competência: r.monthLabel,
                            "Aluguel (R$)": r.rentValue,
                            "Gastos (R$)": r.expenses,
                            "Lucro Líquido (R$)": r.netProfit,
                            Status: r.status,
                            "Recebido Em": r.paidDate || "—",
                        })),
                    },
                    {
                        name: "Gastos Imóveis",
                        headers: ["Imóvel", "Competência", "Categoria", "Descrição", "Valor (R$)"],
                        data: spreadsheet.expenses.map((g) => ({
                            Imóvel: g.propertyName,
                            Competência: g.monthLabel,
                            Categoria: g.category,
                            Descrição: g.description,
                            "Valor (R$)": g.amount,
                        })),
                    },
                    {
                        name: "Empréstimos",
                        headers: ["Cliente", "Modalidade", "Principal (R$)", "Abatido (R$)", "Taxa % a.m.", "Lucro (R$)", "Total Contrato (R$)", "Já Recebido (R$)", "Saldo Restante (R$)", "Início", "Vencimento", "Status", "Recebido Em"],
                        data: spreadsheet.loans.map((l) => ({
                            Cliente: l.clientName,
                            Modalidade: l.modality,
                            "Principal (R$)": l.principal,
                            "Abatido (R$)": l.amortized,
                            "Taxa % a.m.": l.rate,
                            "Lucro (R$)": l.interest,
                            "Total Contrato (R$)": l.total,
                            "Já Recebido (R$)": l.paidAmount,
                            "Saldo Restante (R$)": l.remainingAmount,
                            Início: l.startDate,
                            Vencimento: l.dueDate,
                            Status: l.status,
                            "Recebido Em": l.paidDate || "—",
                        })),
                    },
                    {
                        name: "Capital",
                        headers: ["Instituição", "Produto", "Data Aporte", "% CDI", "Principal (R$)", "Saldo Bruto (R$)", "IOF (R$)", "IR (R$)", "Saldo Líquido (R$)", "Lucro Líquido (R$)"],
                        data: spreadsheet.capital.map((c) => ({
                            Instituição: c.bankName,
                            Produto: c.productName,
                            "Data Aporte": c.depositDate,
                            "% CDI": c.cdiPct,
                            "Principal (R$)": c.principal,
                            "Saldo Bruto (R$)": c.grossBalance,
                            "IOF (R$)": c.iofAmount,
                            "IR (R$)": c.irAmount,
                            "Saldo Líquido (R$)": c.netBalance,
                            "Lucro Líquido (R$)": c.netYield,
                        })),
                    },
                ],
                `gestao-patrimonial-${clock.dateStr}.xlsx`
            );
            showToast("Planilha Excel completa (4 abas) exportada!", "success");
        } catch {
            showToast("Erro ao gerar planilha Excel.", "error");
        }
    };

    const handleExportMonthCsv = async () => {
        try {
            const rows = spreadsheet.rentals
                .filter((r) => r.monthRef === selectedYm)
                .map((r) => ({
                    Imóvel: r.propertyName,
                    Inquilino: r.tenantName,
                    Competência: r.monthLabel,
                    "Aluguel (R$)": r.rentValue,
                    "Gastos (R$)": r.expenses,
                    "Lucro Líquido (R$)": r.netProfit,
                    Status: r.status,
                    "Recebido Em": r.paidDate || "",
                }));

            if (rows.length === 0) {
                showToast("Sem registros de aluguel nesta competência para exportar.", "info");
                return;
            }
            const { exportToCSV } = await import("@/utils/exportUtils");
            const ok = exportToCSV(rows, `alugueis-${selectedYm}.csv`);
            if (ok) showToast("CSV PT-BR exportado!", "success");
        } catch {
            showToast("Erro ao exportar CSV.", "error");
        }
    };

    if (loading) {
        return (
            <div className="page-shell">
                <div className="skeleton" style={{ height: 42, width: 260, marginBottom: 20 }} />
                <div className="skeleton" style={{ height: 190, marginBottom: 20 }} />
                <div className="grid-3">
                    <div className="skeleton" style={{ height: 160 }} />
                    <div className="skeleton" style={{ height: 160 }} />
                    <div className="skeleton" style={{ height: 160 }} />
                </div>
            </div>
        );
    }

    const rentalProgress =
        dashboard.rentalExpected > 0
            ? Math.min(100, Math.round((dashboard.rentalRevenue / dashboard.rentalExpected) * 100))
            : 0;

    const totalUrgent = alerts.filter((a) => a.severity === "danger").length;
    const renderedAlerts = showAllAlerts ? visibleAlerts : visibleAlerts.slice(0, 10);

    return (
        <div className="page-shell">
            {/* Header Executivo */}
            <header className="page-header">
                <div>
                    <div className="page-eyebrow">
                        <Sparkles size={13} />
                        <span>Private Wealth Cockpit</span>
                    </div>
                    <h1>Visão Patrimonial</h1>
                    <div
                        style={{
                            display: "flex",
                            flexWrap: "wrap",
                            alignItems: "center",
                            gap: "0.55rem",
                            marginTop: "0.4rem",
                        }}
                    >
                        <SystemStatus onOpenDetails={() => void openHealthCheck()} />
                        <span className="badge badge-neutral mono">
                            <Clock size={12} />
                            {formatDateBR(clock.dateStr)} · {clock.timeStr}
                        </span>
                    </div>
                </div>

                <div className="header-actions">
                    <div
                        style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.25rem",
                            padding: "0.25rem",
                            background: "var(--bg-surface)",
                            border: "1px solid var(--border-default)",
                            borderRadius: "var(--radius-md)",
                        }}
                    >
                        <button
                            type="button"
                            onClick={() => setSelectedYm((prev) => addMonthsYm(prev, -1))}
                            className="btn btn-ghost btn-sm"
                            aria-label="Mês anterior"
                            style={{ padding: "0.4rem" }}
                        >
                            <ChevronLeft size={16} />
                        </button>
                        <span
                            style={{
                                fontSize: "0.82rem",
                                fontWeight: 700,
                                padding: "0 0.5rem",
                                minWidth: 122,
                                textAlign: "center",
                            }}
                        >
                            {formatMonthYearBR(selectedYm)}
                        </span>
                        <button
                            type="button"
                            onClick={() => setSelectedYm((prev) => addMonthsYm(prev, 1))}
                            className="btn btn-ghost btn-sm"
                            aria-label="Próximo mês"
                            style={{ padding: "0.4rem" }}
                        >
                            <ChevronRight size={16} />
                        </button>
                    </div>

                    <button
                        type="button"
                        onClick={toggleHideValues}
                        className="btn btn-secondary btn-icon hide-below-desktop"
                        aria-label={hideValues ? "Mostrar valores" : "Ocultar valores"}
                        title={hideValues ? "Mostrar valores (Shift+H)" : "Ocultar valores (Shift+H)"}
                    >
                        {hideValues ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>

                    <button
                        type="button"
                        onClick={() => setLogsOpen(true)}
                        className="btn btn-secondary btn-icon"
                        aria-label="Logs do sistema"
                        title="Logs de rotinas"
                    >
                        <Terminal size={17} />
                    </button>

                    <button
                        type="button"
                        onClick={() => void refreshData()}
                        className="btn btn-secondary btn-icon hide-below-desktop"
                        aria-label="Sincronizar"
                        title="Atualizar tudo"
                    >
                        <RefreshCw size={17} className={syncStatus === "syncing" ? "spin-anim" : ""} />
                    </button>
                </div>
            </header>

            {/* Hero Patrimonial Consolidado */}
            <section className="hero-card" style={{ marginBottom: "1.5rem" }}>
                <div
                    style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
                        gap: "1.5rem",
                        alignItems: "center",
                    }}
                >
                    <div>
                        <span
                            style={{
                                fontSize: "0.72rem",
                                fontWeight: 700,
                                textTransform: "uppercase",
                                letterSpacing: "0.09em",
                                color: "var(--text-secondary)",
                            }}
                        >
                            Patrimônio Líquido Ativo (Capital + Principal na Rua)
                        </span>
                        <div
                            className="mono"
                            style={{
                                fontSize: "clamp(1.9rem, 3.6vw, 2.65rem)",
                                fontWeight: 800,
                                marginTop: "0.35rem",
                                color: "var(--text-primary)",
                                letterSpacing: "-0.03em",
                            }}
                        >
                            {formatBRL(dashboard.totalPatrimony, { hide: hideValues })}
                        </div>
                        <div
                            style={{
                                display: "flex",
                                flexWrap: "wrap",
                                gap: "0.5rem",
                                marginTop: "0.75rem",
                            }}
                        >
                            {capitalSummary && (
                                <span className="badge badge-success mono">
                                    <TrendingUp size={12} />
                                    CDI {capitalSummary.cdi_annual_rate.toFixed(2).replace(".", ",")}% · Hoje{" "}
                                    {formatBRL(dashboard.capitalDailyYieldNet, { hide: hideValues, showSign: true })}
                                </span>
                            )}
                            {dashboard.realEstateMarketValue > 0 && (
                                <span className="badge badge-accent mono">
                                    Imóveis: {formatBRL(dashboard.realEstateMarketValue, { hide: hideValues, compact: true })}
                                </span>
                            )}
                            <span className="badge badge-neutral">
                                {dashboard.activePropertiesCount} {dashboard.activePropertiesCount === 1 ? "imóvel" : "imóveis"} ·{" "}
                                {dashboard.activeLoansCount} {dashboard.activeLoansCount === 1 ? "empréstimo" : "empréstimos"}
                            </span>
                        </div>
                    </div>

                    <div
                        style={{
                            display: "grid",
                            gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                            gap: "0.75rem",
                        }}
                    >
                        <div
                            className="card-subtle"
                            style={{ background: "rgba(9, 11, 16, 0.55)", borderColor: "var(--border-default)", minWidth: 0 }}
                        >
                            <div className="kpi-label">Lucro Operacional ({formatMonthYearBR(selectedYm).split(" ")[0]})</div>
                            <div
                                className={`kpi-value ${dashboard.operationalNetProfit < 0 ? "text-danger" : "text-success"}`}
                                style={{ marginTop: "0.25rem", fontSize: "clamp(0.95rem, 3.4vw, 1.38rem)" }}
                            >
                                {formatBRL(dashboard.operationalNetProfit, { hide: hideValues, showSign: true })}
                            </div>
                            <div className="kpi-meta" style={{ marginTop: "0.2rem" }}>
                                Aluguéis líq. + lucro real juros
                            </div>
                        </div>

                        <div
                            className="card-subtle"
                            style={{ background: "rgba(9, 11, 16, 0.55)", borderColor: "var(--border-default)", minWidth: 0 }}
                        >
                            <div className="kpi-label">Alertas Vencidos</div>
                            <div
                                className={`kpi-value ${totalUrgent > 0 ? "text-danger" : "text-success"}`}
                                style={{ marginTop: "0.25rem" }}
                            >
                                {totalUrgent}
                            </div>
                            <div className="kpi-meta" style={{ marginTop: "0.2rem" }}>
                                {totalUrgent === 0 ? "Tudo em dia hoje" : "Cobranças vencidas"}
                            </div>
                        </div>
                    </div>
                </div>
            </section>

            {/* 3 Blocos Vivos dos Pilares Financeiros */}
            <section className="grid-3" style={{ marginBottom: "1.5rem" }}>
                <Link href="/properties" className="card card-interactive" style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                            <div className="badge badge-accent" style={{ padding: "0.45rem", borderRadius: "0.65rem" }}>
                                <Building2 size={18} />
                            </div>
                            <div>
                                <h3 style={{ fontSize: "0.98rem" }}>Imóveis</h3>
                                <span style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                                    {dashboard.activePropertiesCount} {dashboard.activePropertiesCount === 1 ? "contrato ativo" : "contratos ativos"}
                                </span>
                            </div>
                        </div>
                        <ArrowUpRight size={18} className="text-muted" />
                    </div>

                    <div>
                        <div className="kpi-label">Lucro Líquido ({formatMonthYearBR(selectedYm).split(" ")[0]})</div>
                        <div
                            className={`mono ${dashboard.rentalNetProfit < 0 ? "text-danger" : "text-primary"}`}
                            style={{ fontSize: "1.45rem", fontWeight: 800, marginTop: "0.15rem" }}
                        >
                            {formatBRL(dashboard.rentalNetProfit, { hide: hideValues })}
                        </div>
                    </div>

                    <div>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.75rem", marginBottom: "0.35rem" }}>
                            <span className="text-secondary">
                                Recebido: <strong className="mono text-primary">{formatBRL(dashboard.rentalRevenue, { hide: hideValues })}</strong>
                            </span>
                            <span className="mono text-muted">{rentalProgress}%</span>
                        </div>
                        <div className="progress-bar">
                            <div className="progress-fill" style={{ width: `${rentalProgress}%` }} />
                        </div>
                    </div>

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "0.76rem" }}>
                        <span className="text-muted">
                            Gastos: <span className="mono text-danger">{formatBRL(dashboard.rentalExpenses, { hide: hideValues })}</span>
                        </span>
                        {dashboard.overdueRentalsCount > 0 ? (
                            <span className="badge badge-danger">
                                {dashboard.overdueRentalsCount} {dashboard.overdueRentalsCount === 1 ? "atrasado" : "atrasados"}
                            </span>
                        ) : dashboard.pendingRentalsCount > 0 ? (
                            <span className="badge badge-warning">
                                {dashboard.pendingRentalsCount} {dashboard.pendingRentalsCount === 1 ? "pendente" : "pendentes"}
                            </span>
                        ) : (
                            <span className="badge badge-success">Em dia</span>
                        )}
                    </div>
                </Link>

                <Link href="/loans" className="card card-interactive" style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                            <div className="badge badge-success" style={{ padding: "0.45rem", borderRadius: "0.65rem" }}>
                                <Banknote size={18} />
                            </div>
                            <div>
                                <h3 style={{ fontSize: "0.98rem" }}>Empréstimos</h3>
                                <span style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                                    {dashboard.activeLoansCount} {dashboard.activeLoansCount === 1 ? "contrato ativo" : "contratos ativos"}
                                </span>
                            </div>
                        </div>
                        <ArrowUpRight size={18} className="text-muted" />
                    </div>

                    <div>
                        <div className="kpi-label">Lucro de Juros ({formatMonthYearBR(selectedYm).split(" ")[0]})</div>
                        <div className="mono text-success" style={{ fontSize: "1.45rem", fontWeight: 800, marginTop: "0.15rem" }}>
                            {formatBRL(dashboard.totalLoanInterestReceived, { hide: hideValues, showSign: true })}
                        </div>
                    </div>

                    <div className="card-subtle" style={{ padding: "0.65rem 0.8rem", display: "flex", justifyContent: "space-between", fontSize: "0.78rem" }}>
                        <span className="text-secondary">Saldo Devedor na Rua</span>
                        <span className="mono text-primary" style={{ fontWeight: 700 }}>
                            {formatBRL(dashboard.activeLoansPrincipal, { hide: hideValues })}
                        </span>
                    </div>

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "0.76rem" }}>
                        <span className="text-muted">
                            A receber: <span className="mono text-success">{formatBRL(dashboard.activeLoansTotalRemaining, { hide: hideValues })}</span>
                        </span>
                        {dashboard.overdueLoansCount > 0 ? (
                            <span className="badge badge-danger">
                                {dashboard.overdueLoansCount} {dashboard.overdueLoansCount === 1 ? "vencido" : "vencidos"}
                            </span>
                        ) : (
                            <span className="badge badge-success">Em dia</span>
                        )}
                    </div>
                </Link>

                <Link href="/capital" className="card card-interactive" style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                            <div className="badge badge-violet" style={{ padding: "0.45rem", borderRadius: "0.65rem" }}>
                                <Landmark size={18} />
                            </div>
                            <div>
                                <h3 style={{ fontSize: "0.98rem" }}>Capital & CDI</h3>
                                <span style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                                    {capitalSummary
                                        ? `${capitalSummary.lots.length} ${capitalSummary.lots.length === 1 ? "lote" : "lotes"} · ${Number(capitalSummary.weighted_cdi_pct ?? 100).toFixed(1).replace(".", ",")}% CDI`
                                        : "Core Banking"}
                                </span>
                            </div>
                        </div>
                        <ArrowUpRight size={18} className="text-muted" />
                    </div>

                    <div>
                        <div className="kpi-label">Patrimônio Líquido (pós IOF/IR)</div>
                        <div className="mono text-primary" style={{ fontSize: "1.45rem", fontWeight: 800, marginTop: "0.15rem" }}>
                            {formatBRL(dashboard.capitalNetBalance, { hide: hideValues })}
                        </div>
                    </div>

                    <div className="card-subtle" style={{ padding: "0.65rem 0.8rem", display: "flex", justifyContent: "space-between", fontSize: "0.78rem" }}>
                        <span className="text-secondary">Rendimento no Mês</span>
                        <span className="mono text-success" style={{ fontWeight: 700 }}>
                            {formatBRL(dashboard.capitalMonthlyYieldNet, { hide: hideValues, showSign: true })}
                        </span>
                    </div>

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "0.76rem" }}>
                        <span className="text-muted">
                            Lucro acum.: <span className="mono text-success">{formatBRL(dashboard.capitalAccumulatedYieldNet, { hide: hideValues })}</span>
                        </span>
                        <span className="badge badge-violet">Core Banking</span>
                    </div>
                </Link>
            </section>

            {/* Fluxo de Caixa Projetado (30 / 60 / 90 dias) */}
            <section className="card" style={{ marginBottom: "1.5rem" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", marginBottom: "1rem", flexWrap: "wrap" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                        <CalendarClock size={18} className="text-accent" />
                        <h2 style={{ fontSize: "1.02rem" }}>Fluxo de Caixa Projetado (Entradas Previstas)</h2>
                    </div>
                    <span className="badge badge-neutral">Aluguéis + Empréstimos + CDI Líq.</span>
                </div>

                <div className="grid-3">
                    {dashboard.cashflowProjection.map((win) => (
                        <div key={win.days} className="card-subtle" style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                                <span className="kpi-label">Próximos {win.days} dias</span>
                                <span className="badge badge-accent mono">{win.days}d</span>
                            </div>
                            <div className="mono text-success" style={{ fontSize: "1.28rem", fontWeight: 800 }}>
                                {formatBRL(win.totalProjected, { hide: hideValues, showSign: true })}
                            </div>
                            <div style={{ display: "flex", flexDirection: "column", gap: "0.2rem", fontSize: "0.76rem", color: "var(--text-secondary)" }}>
                                <div style={{ display: "flex", justifyContent: "space-between" }}>
                                    <span>Aluguéis</span>
                                    <span className="mono">{formatBRL(win.rentInflow, { hide: hideValues })}</span>
                                </div>
                                <div style={{ display: "flex", justifyContent: "space-between" }}>
                                    <span>Empréstimos</span>
                                    <span className="mono">{formatBRL(win.loanInflow, { hide: hideValues })}</span>
                                </div>
                                <div style={{ display: "flex", justifyContent: "space-between" }}>
                                    <span>CDI Est. (Líq.)</span>
                                    <span className="mono text-accent">{formatBRL(win.capitalYieldEstimate, { hide: hideValues })}</span>
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            </section>

            {/* Central de Atenção + Ações Rápidas */}
            <section style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: "1.25rem" }}>
                <div className="card">
                    <div
                        style={{
                            display: "flex",
                            flexWrap: "wrap",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: "0.75rem",
                            marginBottom: "1rem",
                        }}
                    >
                        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                            <AlertTriangle size={18} className={totalUrgent > 0 ? "text-danger" : "text-warning"} />
                            <h2 style={{ fontSize: "1.05rem" }}>Central de Atenção</h2>
                            <span className="badge badge-neutral mono">{alerts.length}</span>
                        </div>

                        <div className="filter-pills">
                            <button
                                type="button"
                                onClick={() => setAlertFilter("all")}
                                className={`filter-pill ${alertFilter === "all" ? "filter-pill-active" : ""}`}
                            >
                                Todos ({alerts.length})
                            </button>
                            <button
                                type="button"
                                onClick={() => setAlertFilter("danger")}
                                className={`filter-pill ${alertFilter === "danger" ? "filter-pill-active" : ""}`}
                            >
                                Atrasados ({totalUrgent})
                            </button>
                            <button
                                type="button"
                                onClick={() => setAlertFilter("upcoming")}
                                className={`filter-pill ${alertFilter === "upcoming" ? "filter-pill-active" : ""}`}
                            >
                                Próximos & Fiscal ({alerts.length - totalUrgent})
                            </button>
                        </div>
                    </div>

                    {visibleAlerts.length === 0 ? (
                        <div className="empty-state" style={{ padding: "2rem 1rem" }}>
                            <div className="empty-state-icon" style={{ color: "var(--success)", borderColor: "var(--success-border)" }}>
                                <CheckCircle2 size={22} />
                            </div>
                            <div style={{ fontWeight: 600 }}>Nenhuma pendência neste filtro</div>
                            <p style={{ fontSize: "0.84rem" }}>Todos os vencimentos acompanhados estão sob controle.</p>
                        </div>
                    ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
                            {renderedAlerts.map((alert) => {
                                const borderCol =
                                    alert.severity === "danger"
                                        ? "var(--danger-border)"
                                        : alert.severity === "warning"
                                            ? "var(--warning-border)"
                                            : "var(--info-border)";
                                const badgeClass =
                                    alert.severity === "danger"
                                        ? "badge-danger"
                                        : alert.severity === "warning"
                                            ? "badge-warning"
                                            : "badge-info";

                                return (
                                    <div
                                        key={alert.id}
                                        className="card-subtle"
                                        style={{
                                            display: "flex",
                                            flexWrap: "wrap",
                                            alignItems: "center",
                                            justifyContent: "space-between",
                                            gap: "0.75rem",
                                            borderColor: borderCol,
                                        }}
                                    >
                                        <Link href={alert.href} style={{ minWidth: 0, flex: "1 1 220px" }}>
                                            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                                                <span className={`badge ${badgeClass}`}>{alert.category}</span>
                                                <span style={{ fontWeight: 600, fontSize: "0.9rem", color: "var(--text-primary)", wordBreak: "break-word" }}>
                                                    {alert.title}
                                                </span>
                                            </div>
                                            <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)", marginTop: "0.25rem", wordBreak: "break-word" }}>
                                                {alert.subtitle}
                                            </div>
                                        </Link>

                                        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: "0.45rem", flexWrap: "wrap", marginLeft: "auto" }}>
                                            {alert.amount !== undefined && (
                                                <span className="mono" style={{ fontWeight: 700, fontSize: "0.92rem", marginRight: "0.2rem" }}>
                                                    {formatBRL(alert.amount, { hide: hideValues })}
                                                </span>
                                            )}
                                            {alert.whatsappUrl && (
                                                <a
                                                    href={alert.whatsappUrl}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="btn btn-secondary btn-sm"
                                                    title="Cobrar no WhatsApp"
                                                    style={{ padding: "0.35rem 0.55rem" }}
                                                >
                                                    <MessageCircle size={14} />
                                                </a>
                                            )}
                                            {alert.quickAction && (
                                                <button
                                                    type="button"
                                                    onClick={() => void handleQuickAction(alert)}
                                                    disabled={busyAlertId !== null}
                                                    className="btn btn-success btn-sm"
                                                    style={{ padding: "0.35rem 0.65rem" }}
                                                >
                                                    <CheckCircle2 size={14} />
                                                    {busyAlertId === alert.id ? "..." : alert.quickAction.label}
                                                </button>
                                            )}
                                            <Link href={alert.href} className="btn btn-ghost btn-sm" aria-label="Abrir detalhe" style={{ padding: "0.35rem" }}>
                                                <ArrowUpRight size={15} />
                                            </Link>
                                        </div>
                                    </div>
                                );
                            })}

                            {visibleAlerts.length > 10 && (
                                <button
                                    type="button"
                                    onClick={() => setShowAllAlerts((prev) => !prev)}
                                    className="btn btn-ghost btn-sm"
                                    style={{ alignSelf: "center", marginTop: "0.25rem" }}
                                >
                                    {showAllAlerts
                                        ? "Mostrar menos"
                                        : `Ver mais ${visibleAlerts.length - 10} alerta(s)`}
                                </button>
                            )}
                        </div>
                    )}
                </div>

                {/* Barra de Relatórios e Exportação */}
                <div className="grid-3">
                    <Link href="/spreadsheet" className="card card-interactive" style={{ display: "flex", alignItems: "center", gap: "0.85rem" }}>
                        <div className="badge badge-accent" style={{ padding: "0.6rem", borderRadius: "0.75rem" }}>
                            <FileSpreadsheet size={20} />
                        </div>
                        <div>
                            <div style={{ fontWeight: 700, fontSize: "0.94rem" }}>Planilha Geral</div>
                            <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                                Aluguéis, Gastos, Empréstimos e Capital
                            </div>
                        </div>
                    </Link>

                    <button
                        type="button"
                        onClick={() => void handleExportAllExcel()}
                        className="card card-interactive"
                        style={{ display: "flex", alignItems: "center", gap: "0.85rem", textAlign: "left" }}
                    >
                        <div className="badge badge-success" style={{ padding: "0.6rem", borderRadius: "0.75rem" }}>
                            <Download size={20} />
                        </div>
                        <div>
                            <div style={{ fontWeight: 700, fontSize: "0.94rem" }}>Exportar Excel (.xlsx)</div>
                            <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                                4 abas consolidadas formatadas
                            </div>
                        </div>
                    </button>

                    <button
                        type="button"
                        onClick={() => void handleExportMonthCsv()}
                        className="card card-interactive"
                        style={{ display: "flex", alignItems: "center", gap: "0.85rem", textAlign: "left" }}
                    >
                        <div className="badge badge-info" style={{ padding: "0.6rem", borderRadius: "0.75rem" }}>
                            <Download size={20} />
                        </div>
                        <div>
                            <div style={{ fontWeight: 700, fontSize: "0.94rem" }}>CSV Aluguéis ({selectedYm})</div>
                            <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                                Formato PT-BR compatível com SOMA()
                            </div>
                        </div>
                    </button>
                </div>
            </section>

            <SystemHealthModal
                isOpen={healthOpen}
                onClose={() => setHealthOpen(false)}
                loading={healthLoading}
                data={healthData}
                onRunMaintenance={handleRunMaintenance}
                runningMaintenance={runningMaintenance}
            />

            <LogViewer isOpen={logsOpen} onClose={() => setLogsOpen(false)} />
        </div>
    );
}
