"use client";

import React, { useMemo, useState } from "react";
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
    LogOut,
    Sparkles,
} from "lucide-react";
import { useApp } from "@/context/AppContext";
import { useAuth } from "@/context/AuthContext";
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
import { formatBRL } from "@/utils/formatters";
import { calcularVencimentoParcela } from "@/utils/loanEngine";
import { getRentPaymentStatus } from "@/utils/propertyEngine";
import { exportToCSV, exportToExcel } from "@/utils/exportUtils";

interface SmartAlert {
    id: string;
    severity: "danger" | "warning" | "info";
    category: "Imóvel" | "Empréstimo" | "Capital";
    title: string;
    subtitle: string;
    amount?: number;
    href: string;
    sortScore: number;
}

export default function DashboardPage() {
    const {
        imoveis,
        imoveisPagamentos,
        emprestimos,
        emprestimosMeses,
        nisCalendar,
        capitalSummary,
        loading,
        syncStatus,
        hideValues,
        toggleHideValues,
        refreshData,
    } = useApp();
    const { signOut } = useAuth();
    const { showToast } = useToast();

    const nowBrt = getNowBRT();
    const [selectedYm, setSelectedYm] = useState(nowBrt.yearMonth);
    const [alertFilter, setAlertFilter] = useState<"all" | "danger" | "upcoming">("all");

    const [healthOpen, setHealthOpen] = useState(false);
    const [healthLoading, setHealthLoading] = useState(false);
    const [runningMaintenance, setRunningMaintenance] = useState(false);
    const [healthData, setHealthData] = useState<HealthCheckData | null>(null);
    const [logsOpen, setLogsOpen] = useState(false);

    const { dashboard, spreadsheet } = useFinancialData(selectedYm);

    const openHealthCheck = async () => {
        setHealthOpen(true);
        setHealthLoading(true);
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
                cdiRate: capitalSummary?.cdi_annual_rate || null,
                checkedAt: `${formatDateBR(nowBrt.dateStr)} ${nowBrt.timeStr}`,
            });
        } catch {
            setHealthData({
                dbConnected: false,
                lastCronAt: null,
                lastCronStatus: "error",
                checkedAt: `${formatDateBR(nowBrt.dateStr)} ${nowBrt.timeStr}`,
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
            showToast("Manutenção e snapshots atualizados!", "success");
            await refreshData();
            await openHealthCheck();
        } catch {
            showToast("Não foi possível executar a manutenção agora.", "error");
        } finally {
            setRunningMaintenance(false);
        }
    };

    // Central de Alertas Inteligentes (BRT exato, sem off-by-one, incluindo Capital IOF)
    const alerts = useMemo<SmartAlert[]>(() => {
        const list: SmartAlert[] = [];
        const todayStr = nowBrt.dateStr;

        // 1. Aluguéis atrasados ou vencendo nos próximos 5 dias
        for (const p of imoveisPagamentos) {
            if (p.status === "pago") continue;
            const im = imoveis.find((i) => i.id === p.imovel_id);
            if (!im || !im.ativo) continue;

            const { dueDateStr } = getRentPaymentStatus(p, im.dia_pagamento, p.mes_referencia, todayStr);
            const diff = diffCalendarDays(todayStr, dueDateStr);

            if (diff < 0) {
                list.push({
                    id: `rent-${p.id}`,
                    severity: "danger",
                    category: "Imóvel",
                    title: `${im.nome} — Atrasado há ${Math.abs(diff)} dia(s)`,
                    subtitle: `${im.cliente_nome || "Inquilino"} · Ref. ${formatMonthYearBR(p.mes_referencia)} (Venc. ${formatDateBR(dueDateStr)})`,
                    amount: Number(im.valor_aluguel),
                    href: `/properties/${im.id}`,
                    sortScore: diff,
                });
            } else if (diff <= 5) {
                list.push({
                    id: `rent-${p.id}`,
                    severity: "warning",
                    category: "Imóvel",
                    title: diff === 0 ? `${im.nome} — Vence HOJE` : `${im.nome} — Vence em ${diff} dia(s)`,
                    subtitle: `${im.cliente_nome || "Inquilino"} · Vencimento ${formatDateBR(dueDateStr)}`,
                    amount: Number(im.valor_aluguel),
                    href: `/properties/${im.id}`,
                    sortScore: diff,
                });
            }
        }

        // 2. Parcelas mensais / retiradas NIS de empréstimos ativos
        for (const m of emprestimosMeses) {
            if (m.pago) continue;
            const emp = emprestimos.find((e) => e.id === m.emprestimo_id);
            if (!emp || emp.status !== "ativo") continue;

            const dueStr = formatLocalDateISO(
                calcularVencimentoParcela(emp, m.mes_referencia, nisCalendar, m.data_vencimento)
            );
            const diff = diffCalendarDays(todayStr, dueStr);
            const labelTipo = emp.tipo === "cartao" ? "Retirada NIS" : "Juros Mensal";

            if (diff < 0) {
                list.push({
                    id: `loan-m-${m.id}`,
                    severity: "danger",
                    category: "Empréstimo",
                    title: `${emp.cliente_nome} — ${labelTipo} atrasada (${Math.abs(diff)}d)`,
                    subtitle: `Ref. ${formatMonthYearBR(m.mes_referencia)} · Venc. ${formatDateBR(dueStr)}`,
                    amount: Number(m.valor_juros),
                    href: `/loans/${emp.id}`,
                    sortScore: diff,
                });
            } else if (diff <= 5) {
                list.push({
                    id: `loan-m-${m.id}`,
                    severity: "warning",
                    category: "Empréstimo",
                    title:
                        diff === 0
                            ? `${emp.cliente_nome} — ${labelTipo} HOJE`
                            : `${emp.cliente_nome} — ${labelTipo} em ${diff}d`,
                    subtitle: `Vencimento ${formatDateBR(dueStr)}`,
                    amount: Number(m.valor_juros),
                    href: `/loans/${emp.id}`,
                    sortScore: diff,
                });
            }
        }

        // 3. Vencimento final de empréstimos comuns
        for (const emp of emprestimos) {
            if (emp.status !== "ativo" || emp.tipo === "cartao" || !emp.data_fim) continue;
            const dueStr = emp.data_fim.slice(0, 10);
            const diff = diffCalendarDays(todayStr, dueStr);
            const valor = emp.cobranca_mensal
                ? Number(emp.valor_emprestado)
                : Number(emp.valor_emprestado) + Number(emp.juros_total_contratado || 0);

            if (diff < 0) {
                list.push({
                    id: `loan-end-${emp.id}`,
                    severity: "danger",
                    category: "Empréstimo",
                    title: `${emp.cliente_nome} — Contrato vencido há ${Math.abs(diff)}d`,
                    subtitle: `Quitação final prevista para ${formatDateBR(dueStr)}`,
                    amount: valor,
                    href: `/loans/${emp.id}`,
                    sortScore: diff,
                });
            } else if (diff <= 5) {
                list.push({
                    id: `loan-end-${emp.id}`,
                    severity: "warning",
                    category: "Empréstimo",
                    title:
                        diff === 0
                            ? `${emp.cliente_nome} — Quitação HOJE`
                            : `${emp.cliente_nome} — Quitação em ${diff}d`,
                    subtitle: `Vencimento final em ${formatDateBR(dueStr)}`,
                    amount: valor,
                    href: `/loans/${emp.id}`,
                    sortScore: diff,
                });
            }
        }

        // 4. Alertas inteligentes de Capital (lotes prestes a zerar IOF em <= 4 dias)
        for (const lot of capitalSummary?.lots || []) {
            if (!lot.iof_exempt && lot.days_until_iof_free > 0 && lot.days_until_iof_free <= 4) {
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
        }

        return list.sort((a, b) => a.sortScore - b.sortScore);
    }, [imoveis, imoveisPagamentos, emprestimos, emprestimosMeses, nisCalendar, capitalSummary, nowBrt.dateStr]);

    const visibleAlerts = useMemo(() => {
        if (alertFilter === "danger") return alerts.filter((a) => a.severity === "danger");
        if (alertFilter === "upcoming") return alerts.filter((a) => a.severity !== "danger");
        return alerts;
    }, [alerts, alertFilter]);

    const handleExportAllExcel = () => {
        exportToExcel(
            [
                {
                    name: "Aluguéis",
                    data: spreadsheet.rentals.map((r) => ({
                        Imóvel: r.propertyName,
                        Inquilino: r.tenantName,
                        Competência: r.monthLabel,
                        Aluguel: r.rentValue,
                        Gastos: r.expenses,
                        "Lucro Líquido": r.netProfit,
                        Status: r.status,
                        "Recebido Em": r.paidDate || "—",
                    })),
                },
                {
                    name: "Empréstimos",
                    data: spreadsheet.loans.map((l) => ({
                        Cliente: l.clientName,
                        Modalidade: l.modality,
                        Principal: l.principal,
                        "Taxa % a.m.": l.rate,
                        Lucro: l.interest,
                        "Total Contrato": l.total,
                        "Já Recebido": l.paidAmount,
                        "Saldo Restante": l.remainingAmount,
                        Início: l.startDate,
                        Vencimento: l.dueDate,
                        Status: l.status,
                        "Recebido Em": l.paidDate || "—",
                    })),
                },
                {
                    name: "Capital",
                    data: spreadsheet.capital.map((c) => ({
                        Instituição: c.bankName,
                        Produto: c.productName,
                        "Data Aporte": c.depositDate,
                        "% CDI": c.cdiPct,
                        Principal: c.principal,
                        "Saldo Bruto": c.grossBalance,
                        IOF: c.iofAmount,
                        IR: c.irAmount,
                        "Saldo Líquido": c.netBalance,
                        "Lucro Líquido": c.netYield,
                    })),
                },
            ],
            `gestao-patrimonial-${nowBrt.dateStr}.xlsx`
        );
        showToast("Planilha Excel completa exportada!", "success");
    };

    const handleExportMonthCsv = () => {
        const rows = spreadsheet.rentals
            .filter((r) => r.monthRef === selectedYm)
            .map((r) => ({
                Imóvel: r.propertyName,
                Inquilino: r.tenantName,
                Competência: r.monthLabel,
                Aluguel: r.rentValue,
                Gastos: r.expenses,
                "Lucro Líquido": r.netProfit,
                Status: r.status,
                "Recebido Em": r.paidDate || "",
            }));

        if (rows.length === 0) {
            showToast("Sem registros de aluguel nesta competência para exportar.", "info");
            return;
        }
        exportToCSV(rows, `alugueis-${selectedYm}.csv`);
        showToast("CSV PT-BR exportado!", "success");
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
                            {formatDateBR(nowBrt.dateStr)} · {nowBrt.timeStr}
                        </span>
                    </div>
                </div>

                <div className="header-actions">
                    {/* Seletor de Competência */}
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
                        className="btn btn-secondary btn-icon"
                        aria-label={hideValues ? "Mostrar valores" : "Ocultar valores"}
                        title={hideValues ? "Mostrar valores" : "Ocultar valores"}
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
                        className="btn btn-secondary btn-icon"
                        aria-label="Sincronizar"
                        title="Atualizar tudo"
                    >
                        <RefreshCw size={17} className={syncStatus === "syncing" ? "spin-anim" : ""} />
                    </button>

                    <button
                        type="button"
                        onClick={() => void signOut()}
                        className="btn btn-danger-outline btn-icon hide-desktop"
                        aria-label="Sair"
                        title="Sair"
                        style={{ display: "inline-flex" }}
                    >
                        <LogOut size={16} />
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
                            Patrimônio Líquido Ativo (Capital + Empréstimos)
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
                            <span className="badge badge-neutral">
                                {dashboard.activePropertiesCount} imóveis · {dashboard.activeLoansCount} empréstimos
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
                            style={{ background: "rgba(9, 11, 16, 0.55)", borderColor: "var(--border-default)" }}
                        >
                            <div className="kpi-label">Lucro Operacional ({formatMonthYearBR(selectedYm).split(" ")[0]})</div>
                            <div
                                className={`kpi-value ${dashboard.operationalNetProfit < 0 ? "text-danger" : "text-success"}`}
                                style={{ marginTop: "0.25rem" }}
                            >
                                {formatBRL(dashboard.operationalNetProfit, { hide: hideValues, showSign: true })}
                            </div>
                            <div className="kpi-meta" style={{ marginTop: "0.2rem" }}>
                                Aluguéis líq. + juros recebidos
                            </div>
                        </div>

                        <div
                            className="card-subtle"
                            style={{ background: "rgba(9, 11, 16, 0.55)", borderColor: "var(--border-default)" }}
                        >
                            <div className="kpi-label">Pendências Críticas</div>
                            <div
                                className={`kpi-value ${totalUrgent > 0 ? "text-danger" : "text-success"}`}
                                style={{ marginTop: "0.25rem" }}
                            >
                                {totalUrgent}
                            </div>
                            <div className="kpi-meta" style={{ marginTop: "0.2rem" }}>
                                {totalUrgent === 0 ? "Tudo em dia hoje" : "Itens vencidos"}
                            </div>
                        </div>
                    </div>
                </div>
            </section>

            {/* 3 Blocos Vivos dos Pilares Financeiros */}
            <section className="grid-3" style={{ marginBottom: "1.5rem" }}>
                {/* Pilar 1: Imóveis */}
                <Link href="/properties" className="card card-interactive" style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                            <div className="badge badge-accent" style={{ padding: "0.45rem", borderRadius: "0.65rem" }}>
                                <Building2 size={18} />
                            </div>
                            <div>
                                <h3 style={{ fontSize: "0.98rem" }}>Imóveis</h3>
                                <span style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                                    {dashboard.activePropertiesCount} contratos ativos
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
                            <span className="badge badge-danger">{dashboard.overdueRentalsCount} atrasado(s)</span>
                        ) : dashboard.pendingRentalsCount > 0 ? (
                            <span className="badge badge-warning">{dashboard.pendingRentalsCount} pendente(s)</span>
                        ) : (
                            <span className="badge badge-success">Em dia</span>
                        )}
                    </div>
                </Link>

                {/* Pilar 2: Empréstimos */}
                <Link href="/loans" className="card card-interactive" style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                            <div className="badge badge-success" style={{ padding: "0.45rem", borderRadius: "0.65rem" }}>
                                <Banknote size={18} />
                            </div>
                            <div>
                                <h3 style={{ fontSize: "0.98rem" }}>Empréstimos</h3>
                                <span style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                                    {dashboard.activeLoansCount} contratos ativos
                                </span>
                            </div>
                        </div>
                        <ArrowUpRight size={18} className="text-muted" />
                    </div>

                    <div>
                        <div className="kpi-label">Juros Recebidos ({formatMonthYearBR(selectedYm).split(" ")[0]})</div>
                        <div className="mono text-success" style={{ fontSize: "1.45rem", fontWeight: 800, marginTop: "0.15rem" }}>
                            {formatBRL(dashboard.totalLoanInterestReceived, { hide: hideValues, showSign: true })}
                        </div>
                    </div>

                    <div className="card-subtle" style={{ padding: "0.65rem 0.8rem", display: "flex", justifyContent: "space-between", fontSize: "0.78rem" }}>
                        <span className="text-secondary">Capital na Rua</span>
                        <span className="mono text-primary" style={{ fontWeight: 700 }}>
                            {formatBRL(dashboard.activeLoansPrincipal, { hide: hideValues })}
                        </span>
                    </div>

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "0.76rem" }}>
                        <span className="text-muted">
                            Lucro prev.: <span className="mono text-success">{formatBRL(dashboard.activeLoansExpectedProfit, { hide: hideValues })}</span>
                        </span>
                        {dashboard.overdueLoansCount > 0 ? (
                            <span className="badge badge-danger">{dashboard.overdueLoansCount} vencido(s)</span>
                        ) : (
                            <span className="badge badge-success">Em dia</span>
                        )}
                    </div>
                </Link>

                {/* Pilar 3: Capital & Investimentos (AGORA 100% VIVO!) */}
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
                                        ? `${capitalSummary.lots.length} lote(s) em ${capitalSummary.banks.filter((b) => b.lot_count > 0).length} banco(s)`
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
                        <span className="text-secondary">Rendimento Hoje</span>
                        <span className="mono text-success" style={{ fontWeight: 700 }}>
                            {formatBRL(dashboard.capitalDailyYieldNet, { hide: hideValues, showSign: true })}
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

            {/* Central de Atenção + Ações Rápidas */}
            <section
                style={{
                    display: "grid",
                    gridTemplateColumns: "minmax(0, 1fr)",
                    gap: "1.25rem",
                }}
            >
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
                                Próximos & IOF ({alerts.length - totalUrgent})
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
                            {visibleAlerts.slice(0, 12).map((alert) => {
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
                                    <Link
                                        key={alert.id}
                                        href={alert.href}
                                        className="card-subtle"
                                        style={{
                                            display: "flex",
                                            flexWrap: "wrap",
                                            alignItems: "center",
                                            justifyContent: "space-between",
                                            gap: "0.75rem",
                                            borderColor: borderCol,
                                            transition: "background-color 0.15s ease",
                                        }}
                                    >
                                        <div style={{ minWidth: 0, flex: 1 }}>
                                            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                                                <span className={`badge ${badgeClass}`}>{alert.category}</span>
                                                <span style={{ fontWeight: 600, fontSize: "0.9rem", color: "var(--text-primary)" }}>
                                                    {alert.title}
                                                </span>
                                            </div>
                                            <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)", marginTop: "0.25rem" }}>
                                                {alert.subtitle}
                                            </div>
                                        </div>

                                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                                            {alert.amount !== undefined && (
                                                <span className="mono" style={{ fontWeight: 700, fontSize: "0.92rem" }}>
                                                    {formatBRL(alert.amount, { hide: hideValues })}
                                                </span>
                                            )}
                                            <ArrowUpRight size={16} className="text-muted" />
                                        </div>
                                    </Link>
                                );
                            })}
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
                                Aluguéis, Empréstimos e Capital
                            </div>
                        </div>
                    </Link>

                    <button
                        type="button"
                        onClick={handleExportAllExcel}
                        className="card card-interactive"
                        style={{ display: "flex", alignItems: "center", gap: "0.85rem", textAlign: "left" }}
                    >
                        <div className="badge badge-success" style={{ padding: "0.6rem", borderRadius: "0.75rem" }}>
                            <Download size={20} />
                        </div>
                        <div>
                            <div style={{ fontWeight: 700, fontSize: "0.94rem" }}>Exportar Excel (.xlsx)</div>
                            <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                                3 abas consolidadas
                            </div>
                        </div>
                    </button>

                    <button
                        type="button"
                        onClick={handleExportMonthCsv}
                        className="card card-interactive"
                        style={{ display: "flex", alignItems: "center", gap: "0.85rem", textAlign: "left" }}
                    >
                        <div className="badge badge-info" style={{ padding: "0.6rem", borderRadius: "0.75rem" }}>
                            <Download size={20} />
                        </div>
                        <div>
                            <div style={{ fontWeight: 700, fontSize: "0.94rem" }}>CSV Aluguéis ({selectedYm})</div>
                            <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                                Formato PT-BR compatível com Excel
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
