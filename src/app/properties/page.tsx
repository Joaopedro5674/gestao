"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
    Building2,
    Plus,
    Search,
    Edit3,
    Receipt,
    ArrowUpRight,
    Calendar,
    User,
    MessageCircle,
    ChevronLeft,
    ChevronRight,
    TrendingUp,
} from "lucide-react";
import { useApp } from "@/context/AppContext";
import ExpenseModal from "@/components/ExpenseModal";
import { getNowBRT } from "@/utils/dateBrt";
import { formatBRL, getWhatsAppUrl, normalizeSearch, roundMoney } from "@/utils/formatters";
import { calcularCapRate, getPropertySummary } from "@/utils/propertyEngine";
import type { Imovel } from "@/types";

type PropertyFilter = "ativos" | "atrasados" | "pendentes" | "em_dia" | "inativos";

export default function PropertiesPage() {
    const {
        imoveis,
        imoveisPagamentos,
        imoveisGastos,
        capitalSummary,
        loading,
        hideValues,
        adicionarGasto,
    } = useApp();

    const nowBrt = getNowBRT();
    const [viewYear, setViewYear] = useState(nowBrt.year);
    const [search, setSearch] = useState("");
    const [filter, setFilter] = useState<PropertyFilter>("ativos");
    const [expenseTarget, setExpenseTarget] = useState<Imovel | null>(null);

    const enriched = useMemo(() => {
        return imoveis.map((im) => ({
            imovel: im,
            summary: getPropertySummary(
                im,
                imoveisPagamentos,
                imoveisGastos,
                viewYear,
                nowBrt.yearMonth,
                nowBrt.dateStr
            ),
        }));
    }, [imoveis, imoveisPagamentos, imoveisGastos, viewYear, nowBrt.yearMonth, nowBrt.dateStr]);

    // KPIs 100% alinhados com o Dashboard (receita/despesas do mês consideram todos os imóveis; expectativa/atraso apenas ativos)
    const kpis = useMemo(() => {
        const actives = enriched.filter((e) => e.imovel.ativo);
        const expected = roundMoney(actives.reduce((a, e) => a + Number(e.imovel.valor_aluguel || 0), 0));
        const received = roundMoney(enriched.reduce((a, e) => a + e.summary.currentMonthRevenue, 0));
        const expenses = roundMoney(enriched.reduce((a, e) => a + e.summary.currentMonthExpenses, 0));
        const net = roundMoney(received - expenses);

        return {
            expected,
            received,
            expenses,
            net,
            overdueProps: actives.filter((e) => e.summary.primaryStatus === "atrasado").length,
            pendingProps: actives.filter((e) => e.summary.primaryStatus === "pendente").length,
            okProps: actives.filter((e) => e.summary.primaryStatus === "em_dia").length,
            inactiveCount: enriched.filter((e) => !e.imovel.ativo).length,
        };
    }, [enriched]);

    const filtered = useMemo(() => {
        const q = normalizeSearch(search);
        const list = enriched.filter(({ imovel, summary }) => {
            if (filter === "inativos") {
                if (imovel.ativo) return false;
            } else {
                if (!imovel.ativo) return false;
                if (filter === "atrasados" && summary.primaryStatus !== "atrasado") return false;
                if (filter === "pendentes" && summary.primaryStatus !== "pendente") return false;
                if (filter === "em_dia" && summary.primaryStatus !== "em_dia") return false;
            }

            if (q) {
                const hay = normalizeSearch(`${imovel.nome} ${imovel.cliente_nome || ""} ${imovel.endereco || ""}`);
                if (!hay.includes(q)) return false;
            }
            return true;
        });

        // Atrasados sempre no topo para ação imediata
        const order = { atrasado: 0, pendente: 1, em_dia: 2 };
        return list.sort((a, b) => order[a.summary.primaryStatus] - order[b.summary.primaryStatus] || a.imovel.nome.localeCompare(b.imovel.nome));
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
                    <div className="skeleton" style={{ height: 220 }} />
                    <div className="skeleton" style={{ height: 220 }} />
                </div>
            </div>
        );
    }

    const cdiRef = capitalSummary?.cdi_annual_rate ?? 13.65;

    return (
        <div className="page-shell">
            <header className="page-header">
                <div>
                    <div className="page-eyebrow">
                        <Building2 size={13} />
                        <span>Carteira Imobiliária</span>
                    </div>
                    <h1>Meus Imóveis</h1>
                </div>

                <div className="header-actions">
                    <div
                        style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.2rem",
                            padding: "0.2rem",
                            background: "var(--bg-surface)",
                            border: "1px solid var(--border-default)",
                            borderRadius: "var(--radius-md)",
                        }}
                    >
                        <button
                            type="button"
                            onClick={() => setViewYear((y) => y - 1)}
                            className="btn btn-ghost btn-sm"
                            aria-label="Ano anterior"
                            style={{ padding: "0.35rem" }}
                        >
                            <ChevronLeft size={15} />
                        </button>
                        <span className="mono" style={{ fontSize: "0.82rem", fontWeight: 700, padding: "0 0.4rem" }}>
                            {viewYear}
                        </span>
                        <button
                            type="button"
                            onClick={() => setViewYear((y) => y + 1)}
                            className="btn btn-ghost btn-sm"
                            aria-label="Próximo ano"
                            style={{ padding: "0.35rem" }}
                        >
                            <ChevronRight size={15} />
                        </button>
                    </div>

                    <Link href="/properties/new" className="btn btn-primary">
                        <Plus size={17} />
                        Novo Imóvel
                    </Link>
                </div>
            </header>

            {/* KPIs do Mês Atual */}
            <section className="grid-kpi">
                <div className="kpi-card">
                    <span className="kpi-label">Previsto no Mês</span>
                    <span className="kpi-value">{formatBRL(kpis.expected, { hide: hideValues })}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Recebido no Mês</span>
                    <span className="kpi-value text-success">{formatBRL(kpis.received, { hide: hideValues })}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Gastos no Mês</span>
                    <span className={`kpi-value ${kpis.expenses > 0 ? "text-danger" : "text-secondary"}`}>
                        {formatBRL(kpis.expenses, { hide: hideValues })}
                    </span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Lucro Líquido</span>
                    <span className={`kpi-value ${kpis.net < 0 ? "text-danger" : "text-primary"}`}>
                        {formatBRL(kpis.net, { hide: hideValues })}
                    </span>
                </div>
            </section>

            {/* Busca & Filtros */}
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
                    <button
                        type="button"
                        onClick={() => setFilter("ativos")}
                        className={`filter-pill ${filter === "ativos" ? "filter-pill-active" : ""}`}
                    >
                        Ativos ({enriched.length - kpis.inactiveCount})
                    </button>
                    <button
                        type="button"
                        onClick={() => setFilter("atrasados")}
                        className={`filter-pill ${filter === "atrasados" ? "filter-pill-active" : ""}`}
                    >
                        Atrasados ({kpis.overdueProps})
                    </button>
                    <button
                        type="button"
                        onClick={() => setFilter("pendentes")}
                        className={`filter-pill ${filter === "pendentes" ? "filter-pill-active" : ""}`}
                    >
                        Pendentes ({kpis.pendingProps})
                    </button>
                    <button
                        type="button"
                        onClick={() => setFilter("em_dia")}
                        className={`filter-pill ${filter === "em_dia" ? "filter-pill-active" : ""}`}
                    >
                        Em dia ({kpis.okProps})
                    </button>
                    <button
                        type="button"
                        onClick={() => setFilter("inativos")}
                        className={`filter-pill ${filter === "inativos" ? "filter-pill-active" : ""}`}
                    >
                        Inativos ({kpis.inactiveCount})
                    </button>
                </div>

                <div className="search-wrap" style={{ maxWidth: 280 }}>
                    <Search size={15} className="search-icon" />
                    <input
                        type="text"
                        placeholder="Buscar imóvel ou inquilino..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="search-input"
                    />
                </div>
            </div>

            {/* Grade de Cards */}
            {filtered.length === 0 ? (
                <div className="empty-state">
                    <div className="empty-state-icon">
                        <Building2 size={22} />
                    </div>
                    <div style={{ fontWeight: 600 }}>Nenhum imóvel encontrado</div>
                    <p style={{ fontSize: "0.85rem" }}>
                        {search
                            ? "Tente limpar o termo de busca ou trocar o filtro."
                            : "Cadastre seu primeiro imóvel para controlar aluguéis e gastos."}
                    </p>
                    {!search && filter === "ativos" && (
                        <Link href="/properties/new" className="btn btn-primary btn-sm" style={{ marginTop: "0.5rem" }}>
                            <Plus size={15} /> Cadastrar Imóvel
                        </Link>
                    )}
                </div>
            ) : (
                <div className="grid-2">
                    {filtered.map(({ imovel, summary }) => {
                        const statusBadge = !imovel.ativo ? (
                            <span className="badge badge-neutral">Inativo</span>
                        ) : summary.primaryStatus === "atrasado" ? (
                            <span className="badge badge-danger">{summary.overdueCount} Atrasado(s)</span>
                        ) : summary.primaryStatus === "pendente" ? (
                            <span className="badge badge-warning">Pendente</span>
                        ) : (
                            <span className="badge badge-success">Em dia</span>
                        );

                        const capRate = calcularCapRate(Number(imovel.valor_aluguel), imovel.valor_mercado);
                        const whatsUrl = getWhatsAppUrl(
                            imovel.telefone,
                            `Olá ${imovel.cliente_nome || ""}, tudo bem? Referente ao aluguel de ${imovel.nome} (${formatBRL(Number(imovel.valor_aluguel))}).`
                        );

                        return (
                            <article key={imovel.id} className="card" style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.75rem" }}>
                                    <div style={{ minWidth: 0 }}>
                                        <Link
                                            href={`/properties/${imovel.id}`}
                                            style={{ fontSize: "1.08rem", fontWeight: 700, color: "var(--text-primary)" }}
                                        >
                                            {imovel.nome}
                                        </Link>
                                        <div
                                            style={{
                                                display: "flex",
                                                flexWrap: "wrap",
                                                gap: "0.65rem",
                                                marginTop: "0.25rem",
                                                fontSize: "0.8rem",
                                                color: "var(--text-secondary)",
                                            }}
                                        >
                                            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
                                                <User size={13} /> {imovel.cliente_nome || "Sem inquilino"}
                                            </span>
                                            <span className="mono" style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
                                                <Calendar size={13} /> Dia {imovel.dia_pagamento}
                                            </span>
                                            {capRate && (
                                                <span
                                                    className="mono"
                                                    style={{
                                                        display: "inline-flex",
                                                        alignItems: "center",
                                                        gap: "0.25rem",
                                                        color: capRate.annualCapRatePct >= cdiRef * 0.7 ? "var(--success)" : "var(--accent-hover)",
                                                    }}
                                                    title={`Cap Rate anual vs CDI ${cdiRef.toFixed(2)}%`}
                                                >
                                                    <TrendingUp size={12} /> {capRate.annualCapRatePct.toFixed(2).replace(".", ",")}% a.a.
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                    {statusBadge}
                                </div>

                                <div
                                    className="card-subtle"
                                    style={{
                                        display: "flex",
                                        alignItems: "center",
                                        justifyContent: "space-between",
                                        padding: "0.75rem 0.9rem",
                                    }}
                                >
                                    <div>
                                        <div style={{ fontSize: "0.7rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700 }}>
                                            Aluguel Mensal
                                        </div>
                                        <div className="mono" style={{ fontSize: "1.2rem", fontWeight: 800 }}>
                                            {formatBRL(Number(imovel.valor_aluguel), { hide: hideValues })}
                                        </div>
                                    </div>
                                    {summary.currentMonthExpenses > 0 && (
                                        <div style={{ textAlign: "right" }}>
                                            <div style={{ fontSize: "0.7rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700 }}>
                                                Gastos Mês
                                            </div>
                                            <div className="mono text-danger" style={{ fontSize: "0.95rem", fontWeight: 700 }}>
                                                -{formatBRL(summary.currentMonthExpenses, { hide: hideValues })}
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {/* Timeline Anual 12 Meses Interativa */}
                                <div>
                                    <div style={{ fontSize: "0.7rem", color: "var(--text-muted)", marginBottom: "0.4rem", fontWeight: 600 }}>
                                        Histórico {viewYear} (clique em um mês)
                                    </div>
                                    <div
                                        style={{
                                            display: "grid",
                                            gridTemplateColumns: "repeat(12, minmax(0, 1fr))",
                                            gap: "0.28rem",
                                        }}
                                    >
                                        {summary.yearTimeline.map((cell) => {
                                            const bg =
                                                cell.status === "pago"
                                                    ? "var(--success-soft)"
                                                    : cell.status === "atrasado"
                                                        ? "var(--danger-soft)"
                                                        : cell.status === "pendente"
                                                            ? "var(--warning-soft)"
                                                            : "rgba(255,255,255,0.03)";
                                            const color =
                                                cell.status === "pago"
                                                    ? "var(--success)"
                                                    : cell.status === "atrasado"
                                                        ? "var(--danger)"
                                                        : cell.status === "pendente"
                                                            ? "var(--warning)"
                                                            : "var(--text-muted)";
                                            const border =
                                                cell.status === "pago"
                                                    ? "var(--success-border)"
                                                    : cell.status === "atrasado"
                                                        ? "var(--danger-border)"
                                                        : cell.status === "pendente"
                                                            ? "var(--warning-border)"
                                                            : "var(--border-subtle)";

                                            const statusLabel =
                                                cell.status === "sem_registro"
                                                    ? "SEM REGISTRO"
                                                    : cell.status.toUpperCase();

                                            return (
                                                <Link
                                                    key={cell.ym}
                                                    href={`/properties/${imovel.id}?month=${cell.ym}`}
                                                    title={`${cell.label}/${viewYear}: ${statusLabel} (${formatBRL(cell.amount, { hide: hideValues })})`}
                                                    style={{
                                                        height: 28,
                                                        borderRadius: "0.4rem",
                                                        background: bg,
                                                        color,
                                                        border: `1px solid ${border}`,
                                                        display: "flex",
                                                        alignItems: "center",
                                                        justifyContent: "center",
                                                        fontSize: "0.68rem",
                                                        fontWeight: 700,
                                                    }}
                                                >
                                                    {cell.shortLetter}
                                                </Link>
                                            );
                                        })}
                                    </div>
                                </div>

                                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: "auto" }}>
                                    <Link href={`/properties/${imovel.id}`} className="btn btn-primary btn-sm" style={{ flex: 1 }}>
                                        Gerenciar <ArrowUpRight size={14} />
                                    </Link>
                                    {whatsUrl && (
                                        <a
                                            href={whatsUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="btn btn-secondary btn-sm"
                                            title="Enviar mensagem no WhatsApp"
                                        >
                                            <MessageCircle size={14} />
                                        </a>
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => setExpenseTarget(imovel)}
                                        className="btn btn-secondary btn-sm"
                                        title="Registrar gasto neste imóvel"
                                    >
                                        <Receipt size={14} /> + Gasto
                                    </button>
                                    <Link
                                        href={`/properties/${imovel.id}/edit`}
                                        className="btn btn-secondary btn-sm"
                                        title="Editar cadastro do imóvel"
                                    >
                                        <Edit3 size={14} />
                                    </Link>
                                </div>
                            </article>
                        );
                    })}
                </div>
            )}

            <ExpenseModal
                isOpen={Boolean(expenseTarget)}
                onClose={() => setExpenseTarget(null)}
                propertyName={expenseTarget?.nome}
                defaultMonthYm={nowBrt.yearMonth}
                onSave={async ({ descricao, valor, categoria, mesRef }) => {
                    if (!expenseTarget) return;
                    await adicionarGasto({
                        imovel_id: expenseTarget.id,
                        descricao,
                        valor,
                        categoria,
                        mes_ref: mesRef,
                    });
                }}
            />
        </div>
    );
}
