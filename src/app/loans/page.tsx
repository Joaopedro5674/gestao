"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
    Banknote,
    CreditCard,
    Plus,
    Search,
    Calculator,
    Calendar,
    CheckCircle2,
    Edit3,
    ArrowUpRight,
    Eye,
    EyeOff,
    FileCheck,
} from "lucide-react";
import { useApp } from "@/context/AppContext";
import ConfirmationModal from "@/components/ConfirmationModal";
import NisCalendarModal from "@/components/NisCalendarModal";
import LoanCalculatorModal from "@/components/LoanCalculatorModal";
import { formatDateBR, getTodayBRT } from "@/utils/dateBrt";
import { formatBRL, roundMoney } from "@/utils/formatters";
import { getLoanStatusSummary } from "@/utils/loanEngine";
import type { Emprestimo } from "@/types";

type LoanFilter = "todos" | "ativos" | "vencidos" | "comum" | "mensal" | "cartao" | "pagos";

export default function LoansPage() {
    const {
        emprestimos,
        emprestimosMeses,
        nisCalendar,
        loading,
        hideValues,
        marcarEmprestimoPago,
    } = useApp();

    const todayStr = getTodayBRT();
    const [search, setSearch] = useState("");
    const [filter, setFilter] = useState<LoanFilter>("ativos");
    const [revealedPasswords, setRevealedPasswords] = useState<Record<string, boolean>>({});
    const [finishTarget, setFinishTarget] = useState<Emprestimo | null>(null);
    const [nisOpen, setNisOpen] = useState(false);
    const [calcOpen, setCalcOpen] = useState(false);

    const enriched = useMemo(() => {
        return emprestimos
            .map((emp) => ({
                emp,
                summary: getLoanStatusSummary(emp, emprestimosMeses, nisCalendar, todayStr),
            }))
            .sort((a, b) => {
                if (a.summary.isPaid !== b.summary.isPaid) return a.summary.isPaid ? 1 : -1;
                if (a.summary.isOverdue !== b.summary.isOverdue) return a.summary.isOverdue ? -1 : 1;
                return (a.summary.nextDueDateStr || a.emp.data_fim).localeCompare(
                    b.summary.nextDueDateStr || b.emp.data_fim
                );
            });
    }, [emprestimos, emprestimosMeses, nisCalendar, todayStr]);

    const kpis = useMemo(() => {
        const actives = enriched.filter((x) => !x.summary.isPaid);
        return {
            principalOnStreet: roundMoney(actives.reduce((a, x) => a + Number(x.emp.valor_emprestado), 0)),
            expectedProfit: roundMoney(actives.reduce((a, x) => a + x.summary.profitAmount, 0)),
            alreadyReceived: roundMoney(actives.reduce((a, x) => a + x.summary.paidAmount, 0)),
            overdueCount: actives.filter((x) => x.summary.isOverdue).length,
            activeCount: actives.length,
            paidCount: enriched.length - actives.length,
        };
    }, [enriched]);

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        return enriched.filter(({ emp, summary }) => {
            if (filter === "ativos" && summary.isPaid) return false;
            if (filter === "pagos" && !summary.isPaid) return false;
            if (filter === "vencidos" && !summary.isOverdue) return false;
            if (filter === "cartao" && emp.tipo !== "cartao") return false;
            if (filter === "comum" && (emp.tipo === "cartao" || emp.cobranca_mensal)) return false;
            if (filter === "mensal" && (emp.tipo === "cartao" || !emp.cobranca_mensal)) return false;

            if (q) {
                const hay = `${emp.cliente_nome} ${emp.telefone || ""} ${emp.numero_cheque || ""} ${emp.observacoes || ""}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }, [enriched, filter, search]);

    if (loading) {
        return (
            <div className="page-shell">
                <div className="skeleton" style={{ height: 48, width: 240, marginBottom: 20 }} />
                <div className="grid-kpi">
                    <div className="skeleton" style={{ height: 92 }} />
                    <div className="skeleton" style={{ height: 92 }} />
                    <div className="skeleton" style={{ height: 92 }} />
                    <div className="skeleton" style={{ height: 92 }} />
                </div>
                <div className="grid-2">
                    <div className="skeleton" style={{ height: 240 }} />
                    <div className="skeleton" style={{ height: 240 }} />
                </div>
            </div>
        );
    }

    return (
        <div className="page-shell">
            <header className="page-header">
                <div>
                    <div className="page-eyebrow">
                        <Banknote size={13} />
                        <span>Carteira de Crédito</span>
                    </div>
                    <h1>Empréstimos</h1>
                    <p className="page-subtitle">
                        {kpis.activeCount} ativo(s) · {kpis.paidCount} quitado(s)
                    </p>
                </div>

                <div className="header-actions">
                    <button type="button" onClick={() => setNisOpen(true)} className="btn btn-secondary btn-sm">
                        <Calendar size={15} /> NIS
                    </button>
                    <button type="button" onClick={() => setCalcOpen(true)} className="btn btn-secondary btn-sm">
                        <Calculator size={15} /> Simulador
                    </button>
                    <Link href="/loans/new?type=cartao" className="btn btn-secondary btn-sm">
                        <CreditCard size={15} /> + Cartão
                    </Link>
                    <Link href="/loans/new" className="btn btn-primary btn-sm">
                        <Plus size={15} /> + Comum
                    </Link>
                </div>
            </header>

            {/* KPIs */}
            <section className="grid-kpi">
                <div className="kpi-card">
                    <span className="kpi-label">Capital na Rua</span>
                    <span className="kpi-value">{formatBRL(kpis.principalOnStreet, { hide: hideValues })}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Lucro Contratado</span>
                    <span className="kpi-value text-success">{formatBRL(kpis.expectedProfit, { hide: hideValues })}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Já Recebido (Ativos)</span>
                    <span className="kpi-value text-info">{formatBRL(kpis.alreadyReceived, { hide: hideValues })}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Contratos Vencidos</span>
                    <span className={`kpi-value ${kpis.overdueCount > 0 ? "text-danger" : "text-success"}`}>
                        {kpis.overdueCount}
                    </span>
                </div>
            </section>

            {/* Filtros & Busca */}
            <div
                style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "0.75rem",
                    marginBottom: "1.25rem",
                }}
            >
                <div className="filter-pills">
                    {(
                        [
                            ["ativos", `Ativos (${kpis.activeCount})`],
                            ["vencidos", `Vencidos (${kpis.overdueCount})`],
                            ["comum", "Comum"],
                            ["mensal", "Juros Mensais"],
                            ["cartao", "Cartão NIS"],
                            ["pagos", `Quitados (${kpis.paidCount})`],
                            ["todos", "Todos"],
                        ] as [LoanFilter, string][]
                    ).map(([key, label]) => (
                        <button
                            key={key}
                            type="button"
                            onClick={() => setFilter(key)}
                            className={`filter-pill ${filter === key ? "filter-pill-active" : ""}`}
                        >
                            {label}
                        </button>
                    ))}
                </div>

                <div className="search-wrap" style={{ maxWidth: 280 }}>
                    <Search size={15} className="search-icon" />
                    <input
                        type="text"
                        placeholder="Nome, telefone, cheque ou obs..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="search-input"
                    />
                </div>
            </div>

            {/* Cards de Empréstimos */}
            {filtered.length === 0 ? (
                <div className="empty-state">
                    <div className="empty-state-icon">
                        <Banknote size={22} />
                    </div>
                    <div style={{ fontWeight: 600 }}>Nenhum empréstimo encontrado</div>
                    <p style={{ fontSize: "0.84rem" }}>
                        {search
                            ? `Sem resultados para "${search}".`
                            : "Não há contratos neste filtro no momento."}
                    </p>
                </div>
            ) : (
                <div className="grid-2">
                    {filtered.map(({ emp, summary }) => {
                        const isCartao = emp.tipo === "cartao";
                        const showPass = Boolean(revealedPasswords[emp.id]);
                        const modalityLabel = isCartao
                            ? `Cartão · NIS ${emp.cartao_final_nis}`
                            : emp.cobranca_mensal
                                ? "Juros Mensais"
                                : "Pagamento Único";

                        const progressPct =
                            summary.totalInstallmentsCount > 0
                                ? Math.round((summary.paidInstallmentsCount / summary.totalInstallmentsCount) * 100)
                                : summary.isPaid
                                    ? 100
                                    : 0;

                        return (
                            <article
                                key={emp.id}
                                className="card"
                                style={{
                                    display: "flex",
                                    flexDirection: "column",
                                    gap: "0.9rem",
                                    borderColor: summary.isOverdue
                                        ? "var(--danger-border)"
                                        : summary.isPaid
                                            ? "var(--success-border)"
                                            : "var(--border-default)",
                                }}
                            >
                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.75rem" }}>
                                    <div>
                                        <Link
                                            href={`/loans/${emp.id}`}
                                            style={{ fontSize: "1.06rem", fontWeight: 700, color: "var(--text-primary)" }}
                                        >
                                            {emp.cliente_nome}
                                        </Link>
                                        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginTop: "0.35rem" }}>
                                            <span className={`badge ${isCartao ? "badge-violet" : "badge-neutral"}`}>
                                                {modalityLabel}
                                            </span>
                                            <span
                                                className={`badge ${
                                                    summary.isPaid
                                                        ? "badge-success"
                                                        : summary.isOverdue
                                                            ? "badge-danger"
                                                            : "badge-accent"
                                                }`}
                                            >
                                                {summary.isPaid
                                                    ? "Quitado"
                                                    : summary.isOverdue
                                                        ? summary.overdueInstallmentsCount > 0
                                                            ? `${summary.overdueInstallmentsCount} Parcela(s) Atrasada(s)`
                                                            : "Vencido"
                                                        : "Em Dia"}
                                            </span>
                                        </div>
                                    </div>

                                    <span className="badge badge-neutral mono">
                                        {Number(emp.juros_mensal).toFixed(2).replace(".", ",")}% a.m.
                                    </span>
                                </div>

                                {/* Valores principais */}
                                <div
                                    className="card-subtle"
                                    style={{
                                        display: "grid",
                                        gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                                        gap: "0.5rem",
                                        padding: "0.75rem",
                                    }}
                                >
                                    <div>
                                        <div style={{ fontSize: "0.68rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700 }}>
                                            Emprestado
                                        </div>
                                        <div className="mono" style={{ fontWeight: 700, fontSize: "0.94rem" }}>
                                            {formatBRL(Number(emp.valor_emprestado), { hide: hideValues })}
                                        </div>
                                    </div>
                                    <div>
                                        <div style={{ fontSize: "0.68rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700 }}>
                                            Lucro
                                        </div>
                                        <div
                                            className={`mono ${summary.profitAmount < 0 ? "text-danger" : "text-success"}`}
                                            style={{ fontWeight: 700, fontSize: "0.94rem" }}
                                        >
                                            {formatBRL(summary.profitAmount, { hide: hideValues, showSign: true })}
                                        </div>
                                    </div>
                                    <div>
                                        <div style={{ fontSize: "0.68rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700 }}>
                                            {summary.isPaid ? "Total Pago" : "Restante"}
                                        </div>
                                        <div className="mono text-primary" style={{ fontWeight: 800, fontSize: "0.94rem" }}>
                                            {formatBRL(summary.isPaid ? summary.totalContractAmount : summary.remainingAmount, { hide: hideValues })}
                                        </div>
                                    </div>
                                </div>

                                {/* Infos de Cartão ou Cheque */}
                                {isCartao && (
                                    <div
                                        style={{
                                            display: "flex",
                                            flexWrap: "wrap",
                                            alignItems: "center",
                                            justifyContent: "space-between",
                                            gap: "0.5rem",
                                            padding: "0.55rem 0.8rem",
                                            borderRadius: "0.65rem",
                                            background: "var(--violet-soft)",
                                            border: "1px solid var(--violet-border)",
                                            fontSize: "0.8rem",
                                        }}
                                    >
                                        <span>
                                            Retirada:{" "}
                                            <strong className="mono">
                                                {formatBRL(Number(emp.cartao_valor_retirada || 0), { hide: hideValues })}
                                            </strong>{" "}
                                            × {emp.cartao_quantidade_meses}m
                                        </span>
                                        {emp.cartao_senha && (
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    setRevealedPasswords((prev) => ({ ...prev, [emp.id]: !prev[emp.id] }))
                                                }
                                                style={{
                                                    display: "inline-flex",
                                                    alignItems: "center",
                                                    gap: "0.35rem",
                                                    color: "var(--violet)",
                                                    fontWeight: 700,
                                                    cursor: "pointer",
                                                }}
                                            >
                                                <span className="mono">{showPass ? emp.cartao_senha : "••••"}</span>
                                                {showPass ? <EyeOff size={14} /> : <Eye size={14} />}
                                            </button>
                                        )}
                                    </div>
                                )}

                                {(emp.numero_cheque || emp.observacoes) && (
                                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                                        {emp.numero_cheque && (
                                            <span className="badge badge-neutral mono">
                                                <FileCheck size={12} /> Cheque #{emp.numero_cheque}
                                            </span>
                                        )}
                                        {emp.observacoes && <span>{emp.observacoes}</span>}
                                    </div>
                                )}

                                {/* Progresso de Parcelas */}
                                {summary.totalInstallmentsCount > 0 && (
                                    <div>
                                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.74rem", marginBottom: "0.3rem" }}>
                                            <span className="text-secondary">
                                                Parcelas: <strong className="mono text-primary">{summary.paidInstallmentsCount}/{summary.totalInstallmentsCount}</strong>
                                            </span>
                                            <span className="mono text-muted">{progressPct}%</span>
                                        </div>
                                        <div className="progress-bar">
                                            <div className="progress-fill" style={{ width: `${progressPct}%` }} />
                                        </div>
                                    </div>
                                )}

                                {/* Datas */}
                                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.76rem", color: "var(--text-muted)" }}>
                                    <span>Início: <span className="mono">{formatDateBR(emp.data_inicio)}</span></span>
                                    <span>
                                        {summary.isPaid ? "Quitado em:" : "Vencimento:"}{" "}
                                        <span className="mono text-secondary">
                                            {formatDateBR(summary.isPaid ? emp.data_pagamento : emp.data_fim)}
                                        </span>
                                    </span>
                                </div>

                                {/* Ações */}
                                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: "auto" }}>
                                    <Link href={`/loans/${emp.id}`} className="btn btn-primary btn-sm" style={{ flex: 1 }}>
                                        Detalhes <ArrowUpRight size={14} />
                                    </Link>
                                    {!summary.isPaid && (
                                        <>
                                            <Link href={`/loans/${emp.id}/edit`} className="btn btn-secondary btn-sm">
                                                <Edit3 size={14} /> Editar
                                            </Link>
                                            <button
                                                type="button"
                                                onClick={() => setFinishTarget(emp)}
                                                className="btn btn-success btn-sm"
                                            >
                                                <CheckCircle2 size={14} /> Quitar
                                            </button>
                                        </>
                                    )}
                                </div>
                            </article>
                        );
                    })}
                </div>
            )}

            <ConfirmationModal
                isOpen={Boolean(finishTarget)}
                onClose={() => setFinishTarget(null)}
                title="Quitar Empréstimo"
                description={`Confirmar recebimento integral e finalização do contrato de "${finishTarget?.cliente_nome || ""}"? Eventuais parcelas mensais em aberto também serão marcadas como pagas.`}
                confirmText="Confirmar Quitação"
                type="success"
                onConfirm={async () => {
                    if (!finishTarget) return;
                    await marcarEmprestimoPago(finishTarget.id);
                    setFinishTarget(null);
                }}
            />

            <NisCalendarModal isOpen={nisOpen} onClose={() => setNisOpen(false)} />
            <LoanCalculatorModal isOpen={calcOpen} onClose={() => setCalcOpen(false)} />
        </div>
    );
}
