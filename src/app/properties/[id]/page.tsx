"use client";

import React, { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
    ArrowLeft,
    Building2,
    Edit3,
    Receipt,
    CheckCircle2,
    RotateCcw,
    Trash2,
    Phone,
    MapPin,
    Calendar,
    User,
    Plus,
    ExternalLink,
    FileText,
    MessageCircle,
    ChevronLeft,
    ChevronRight,
    TrendingUp,
} from "lucide-react";
import { useApp } from "@/context/AppContext";
import ExpenseModal from "@/components/ExpenseModal";
import ConfirmationModal from "@/components/ConfirmationModal";
import DeleteConfirmModal from "@/components/DeleteConfirmModal";
import Modal from "@/components/ui/Modal";
import {
    formatDateBR,
    formatMonthYearBR,
    getNowBRT,
    getTodayBRT,
} from "@/utils/dateBrt";
import {
    formatBRL,
    formatCurrencyInput,
    formatNumberToInput,
    getWhatsAppUrl,
    parseCurrencyInput,
    roundMoney,
} from "@/utils/formatters";
import {
    calcularCapRate,
    calcularEncargosAluguel,
    getPaidRentAmount,
    getPropertySummary,
    getRentPaymentStatus,
} from "@/utils/propertyEngine";
import type { ImovelGasto, ImovelPagamento } from "@/types";

function PropertyDetailContent() {
    const params = useParams();
    const router = useRouter();
    const searchParams = useSearchParams();
    const id = String(params?.id || "");

    const {
        imoveis,
        imoveisPagamentos,
        imoveisGastos,
        capitalSummary,
        loading,
        hideValues,
        receberPagamento,
        desfazerPagamentoAluguel,
        excluirPagamentoAluguel,
        adicionarGasto,
        atualizarGasto,
        deletarGasto,
        deletarImovel,
    } = useApp();

    const nowBrt = getNowBRT();
    const [selectedYear, setSelectedYear] = useState(() => {
        const m = searchParams?.get("month");
        if (m && /^\d{4}-\d{2}$/.test(m)) return Number(m.slice(0, 4));
        return nowBrt.year;
    });
    const [activeTab, setActiveTab] = useState<"financeiro" | "contrato">(
        searchParams?.get("tab") === "contrato" ? "contrato" : "financeiro"
    );

    const [expenseMonthYm, setExpenseMonthYm] = useState<string | null>(null);
    const [editingExpense, setEditingExpense] = useState<ImovelGasto | null>(null);

    const [payModalTarget, setPayModalTarget] = useState<{
        mesRef: string;
        defaultVal: number;
        dueDateStr: string;
    } | null>(null);
    const [payValorRaw, setPayValorRaw] = useState("");
    const [payDateStr, setPayDateStr] = useState(getTodayBRT());
    const [paySubmitting, setPaySubmitting] = useState(false);
    const [payError, setPayError] = useState<string | null>(null);

    const [undoTarget, setUndoTarget] = useState<ImovelPagamento | null>(null);
    const [undoBusy, setUndoBusy] = useState(false);
    const [deletePaymentTarget, setDeletePaymentTarget] = useState<ImovelPagamento | null>(null);
    const [deleteExpenseTarget, setDeleteExpenseTarget] = useState<ImovelGasto | null>(null);
    const [deletePropOpen, setDeletePropOpen] = useState(false);
    const [deleting, setDeleting] = useState(false);

    const [manualMonthOpen, setManualMonthOpen] = useState(false);
    const [manualYm, setManualYm] = useState(nowBrt.yearMonth);
    const [manualValRaw, setManualValRaw] = useState("");
    const [manualDateStr, setManualDateStr] = useState(getTodayBRT());
    const [manualError, setManualError] = useState<string | null>(null);

    const imovel = imoveis.find((i) => i.id === id);

    const propSummary = useMemo(() => {
        if (!imovel) return null;
        return getPropertySummary(
            imovel,
            imoveisPagamentos,
            imoveisGastos,
            selectedYear,
            nowBrt.yearMonth,
            nowBrt.dateStr
        );
    }, [imovel, imoveisPagamentos, imoveisGastos, selectedYear, nowBrt.yearMonth, nowBrt.dateStr]);

    const monthlyLedgers = useMemo(() => {
        if (!imovel) return [];

        const payments = imoveisPagamentos.filter((p) => p.imovel_id === imovel.id);
        const expenses = imoveisGastos.filter((g) => g.imovel_id === imovel.id);

        const ymSet = new Set<string>();
        // Só inclui o mês atual se o imóvel estiver ativo e já tiver iniciado contrato
        const contractStartYm = imovel.data_inicio_contrato?.slice(0, 7) || null;
        if (imovel.ativo && (!contractStartYm || contractStartYm <= nowBrt.yearMonth)) {
            ymSet.add(nowBrt.yearMonth);
        }
        payments.forEach((p) => ymSet.add(p.mes_referencia.slice(0, 7)));
        expenses.forEach((g) => ymSet.add(g.mes_ref.slice(0, 7)));

        return Array.from(ymSet)
            .sort((a, b) => b.localeCompare(a))
            .map((ym) => {
                const payment = payments.find((p) => p.mes_referencia.slice(0, 7) === ym);
                const monthExpenses = expenses.filter((g) => g.mes_ref.slice(0, 7) === ym);
                const totalExpenses = roundMoney(
                    monthExpenses.reduce((acc, g) => acc + (Number(g.valor) || 0), 0)
                );

                // Mês só com gasto (sem linha de pagamento e não é mês atual ativo) -> "somente_gasto" (não vira aluguel atrasado fantasma!)
                const isExpenseOnly = !payment && !(imovel.ativo && ym === nowBrt.yearMonth);
                const check = getRentPaymentStatus(payment, imovel.dia_pagamento, ym, nowBrt.dateStr);
                const isPaid = payment?.status === "pago";
                const rentAmount = isPaid
                    ? getPaidRentAmount(payment, imovel)
                    : isExpenseOnly
                        ? 0
                        : roundMoney(Number(imovel.valor_aluguel));
                const netProfit = roundMoney((isPaid ? rentAmount : 0) - totalExpenses);

                const encargos =
                    !isPaid && !isExpenseOnly && check.status === "atrasado"
                        ? calcularEncargosAluguel(
                              Number(imovel.valor_aluguel),
                              check.dueDateStr,
                              nowBrt.dateStr,
                              Number(imovel.multa_atraso_pct || 0),
                              Number(imovel.juros_mora_dia_pct || 0)
                          )
                        : null;

                return {
                    ym,
                    label: formatMonthYearBR(ym),
                    payment,
                    expenses: monthExpenses,
                    totalExpenses,
                    isExpenseOnly,
                    status: isExpenseOnly ? ("somente_gasto" as const) : check.status,
                    dueDateStr: check.dueDateStr,
                    rentAmount,
                    netProfit,
                    encargos,
                };
            });
    }, [imovel, imoveisPagamentos, imoveisGastos, nowBrt.yearMonth, nowBrt.dateStr]);

    const annualStats = useMemo(() => {
        const yearRows = monthlyLedgers.filter((r) => r.ym.startsWith(`${selectedYear}-`));
        const gross = roundMoney(yearRows.reduce((a, r) => a + (r.status === "pago" ? r.rentAmount : 0), 0));
        const expenses = roundMoney(yearRows.reduce((a, r) => a + r.totalExpenses, 0));
        return { gross, expenses, net: roundMoney(gross - expenses) };
    }, [monthlyLedgers, selectedYear]);

    const manualAlreadyPaid = useMemo(() => {
        if (!imovel || !manualYm) return false;
        return imoveisPagamentos.some(
            (p) => p.imovel_id === imovel.id && p.mes_referencia.slice(0, 7) === manualYm.slice(0, 7) && p.status === "pago"
        );
    }, [imovel, imoveisPagamentos, manualYm]);

    if (loading) {
        return (
            <div className="page-shell">
                <div className="skeleton" style={{ height: 48, width: 260, marginBottom: 20 }} />
                <div className="skeleton" style={{ height: 220 }} />
            </div>
        );
    }

    if (!imovel || !propSummary) {
        return (
            <div className="page-shell page-shell-narrow">
                <div className="empty-state">
                    <div className="empty-state-icon">
                        <Building2 size={22} />
                    </div>
                    <div style={{ fontWeight: 700 }}>Imóvel não encontrado</div>
                    <Link href="/properties" className="btn btn-primary btn-sm" style={{ marginTop: "0.5rem" }}>
                        <ArrowLeft size={15} /> Voltar para Imóveis
                    </Link>
                </div>
            </div>
        );
    }

    const whatsappUrl = getWhatsAppUrl(
        imovel.telefone,
        `Olá ${imovel.cliente_nome || ""}, tudo bem? Referente ao aluguel de ${imovel.nome}.`
    );
    const mapsUrl = imovel.endereco
        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(imovel.endereco)}`
        : null;
    const capRate = calcularCapRate(
        Number(imovel.valor_aluguel),
        imovel.valor_mercado,
        annualStats.expenses / 12
    );
    const cdiRef = capitalSummary?.cdi_annual_rate ?? 13.65;

    const primaryBadge = !imovel.ativo ? (
        <span className="badge badge-neutral">Inativo</span>
    ) : propSummary.primaryStatus === "atrasado" ? (
        <span className="badge badge-danger">{propSummary.overdueCount} Atrasado(s)</span>
    ) : propSummary.primaryStatus === "pendente" ? (
        <span className="badge badge-warning">Pendente</span>
    ) : (
        <span className="badge badge-success">Em dia</span>
    );

    const openPayModal = (mesRef: string, defaultVal: number, dueDateStr: string) => {
        setPayModalTarget({ mesRef, defaultVal, dueDateStr });
        setPayValorRaw(formatNumberToInput(defaultVal));
        setPayDateStr(getTodayBRT());
        setPayError(null);
    };

    const handleConfirmReceive = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!payModalTarget) return;
        setPayError(null);
        const parsed = parseCurrencyInput(payValorRaw);
        if (parsed <= 0) {
            setPayError("Informe um valor maior que zero.");
            return;
        }

        setPaySubmitting(true);
        try {
            await receberPagamento(imovel.id, payModalTarget.mesRef, {
                valor: parsed,
                pagoEm: payDateStr,
            });
            setPayModalTarget(null);
        } catch {
            setPayError("Erro ao registrar recebimento.");
        } finally {
            setPaySubmitting(false);
        }
    };

    const handleConfirmManualPayment = async (e: React.FormEvent) => {
        e.preventDefault();
        setManualError(null);
        const parsed = parseCurrencyInput(manualValRaw || String(imovel.valor_aluguel));
        if (!manualYm || parsed <= 0) {
            setManualError("Informe a competência e um valor maior que zero.");
            return;
        }

        setPaySubmitting(true);
        try {
            await receberPagamento(imovel.id, manualYm, {
                valor: parsed,
                pagoEm: manualDateStr,
            });
            setManualMonthOpen(false);
        } catch {
            setManualError("Erro ao lançar recebimento.");
        } finally {
            setPaySubmitting(false);
        }
    };

    return (
        <div className="page-shell">
            <header className="page-header">
                <div>
                    <Link
                        href="/properties"
                        style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.35rem",
                            fontSize: "0.8rem",
                            color: "var(--text-secondary)",
                            marginBottom: "0.4rem",
                        }}
                    >
                        <ArrowLeft size={14} /> Voltar para Imóveis
                    </Link>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.65rem", flexWrap: "wrap" }}>
                        <h1>{imovel.nome}</h1>
                        {primaryBadge}
                    </div>
                    <p className="page-subtitle">
                        {imovel.cliente_nome || "Sem inquilino"} · Vencimento todo dia{" "}
                        <span className="mono text-primary">{imovel.dia_pagamento}</span>
                    </p>
                </div>

                <div className="header-actions">
                    <button
                        type="button"
                        onClick={() => {
                            setManualYm(nowBrt.yearMonth);
                            setManualValRaw(formatNumberToInput(imovel.valor_aluguel));
                            setManualDateStr(getTodayBRT());
                            setManualError(null);
                            setManualMonthOpen(true);
                        }}
                        className="btn btn-success btn-sm"
                    >
                        <Plus size={15} /> Lançar Recebimento
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            setEditingExpense(null);
                            setExpenseMonthYm(nowBrt.yearMonth);
                        }}
                        className="btn btn-secondary btn-sm"
                    >
                        <Receipt size={15} /> + Gasto
                    </button>
                    <Link href={`/properties/${imovel.id}/edit`} className="btn btn-secondary btn-sm">
                        <Edit3 size={15} /> Editar
                    </Link>
                </div>
            </header>

            {/* Seletor de Ano + KPIs */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "0.75rem" }}>
                <span className="kpi-label">Resumo do Exercício</span>
                <div style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
                    <button type="button" onClick={() => setSelectedYear((y) => y - 1)} className="btn btn-ghost btn-sm" style={{ padding: "0.25rem" }}>
                        <ChevronLeft size={15} />
                    </button>
                    <span className="mono" style={{ fontWeight: 700, fontSize: "0.85rem" }}>{selectedYear}</span>
                    <button type="button" onClick={() => setSelectedYear((y) => y + 1)} className="btn btn-ghost btn-sm" style={{ padding: "0.25rem" }}>
                        <ChevronRight size={15} />
                    </button>
                </div>
            </div>

            <section className="grid-kpi">
                <div className="kpi-card">
                    <span className="kpi-label">Valor do Aluguel</span>
                    <span className="kpi-value">{formatBRL(Number(imovel.valor_aluguel), { hide: hideValues })}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Recebido ({selectedYear})</span>
                    <span className="kpi-value text-success">{formatBRL(annualStats.gross, { hide: hideValues })}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Gastos ({selectedYear})</span>
                    <span className="kpi-value text-danger">{formatBRL(annualStats.expenses, { hide: hideValues })}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Lucro Líquido ({selectedYear})</span>
                    <span className={`kpi-value ${annualStats.net < 0 ? "text-danger" : "text-primary"}`}>
                        {formatBRL(annualStats.net, { hide: hideValues })}
                    </span>
                </div>
            </section>

            {/* Abas */}
            <div style={{ marginBottom: "1.25rem" }}>
                <div className="tabs-bar">
                    <button
                        type="button"
                        onClick={() => setActiveTab("financeiro")}
                        className={`tab-btn ${activeTab === "financeiro" ? "tab-btn-active" : ""}`}
                    >
                        <Calendar size={15} /> Financeiro & Gastos ({monthlyLedgers.length})
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab("contrato")}
                        className={`tab-btn ${activeTab === "contrato" ? "tab-btn-active" : ""}`}
                    >
                        <FileText size={15} /> Contrato & Contato
                    </button>
                </div>
            </div>

            {activeTab === "financeiro" ? (
                <div style={{ display: "flex", flexDirection: "column", gap: "0.9rem" }}>
                    {monthlyLedgers.length === 0 ? (
                        <div className="empty-state">
                            <div className="empty-state-icon"><Calendar size={22} /></div>
                            <div style={{ fontWeight: 600 }}>Nenhuma competência registrada</div>
                            <p style={{ fontSize: "0.85rem" }}>Use &ldquo;Lançar Recebimento&rdquo; ou &ldquo;+ Gasto&rdquo; para começar.</p>
                        </div>
                    ) : (
                        monthlyLedgers.map((row) => {
                            const isPaid = row.status === "pago";
                            const receiptMsg = `✅ *Comprovante de Aluguel*\nImóvel: ${imovel.nome}\nCompetência: ${row.label}\nValor pago: ${formatBRL(row.rentAmount)}\nData: ${row.payment?.pago_em ? formatDateBR(row.payment.pago_em) : formatDateBR(nowBrt.dateStr)}`;
                            const chargeAmount = row.encargos ? row.encargos.totalAtualizado : row.rentAmount;
                            const chargeMsg = row.encargos && (row.encargos.multa > 0 || row.encargos.mora > 0)
                                ? `Olá ${imovel.cliente_nome || ""}, lembrete do aluguel de ${imovel.nome} (${row.label}), vencido em ${formatDateBR(row.dueDateStr)} (${row.encargos.diasAtraso}d de atraso).\n• Aluguel: ${formatBRL(row.rentAmount)}\n• Encargos: ${formatBRL(row.encargos.multa + row.encargos.mora)}\n• Total atualizado: *${formatBRL(chargeAmount)}*`
                                : `Olá ${imovel.cliente_nome || ""}, lembrete do aluguel de ${imovel.nome} (${row.label}), vencimento em ${formatDateBR(row.dueDateStr)} no valor de *${formatBRL(row.rentAmount)}*.`;
                            const rowWhatsUrl = getWhatsAppUrl(imovel.telefone, isPaid ? receiptMsg : chargeMsg);

                            return (
                                <article
                                    key={row.ym}
                                    className="card"
                                    style={{
                                        borderColor:
                                            row.status === "atrasado"
                                                ? "var(--danger-border)"
                                                : isPaid
                                                    ? "var(--success-border)"
                                                    : "var(--border-subtle)",
                                    }}
                                >
                                    <div
                                        style={{
                                            display: "flex",
                                            flexWrap: "wrap",
                                            alignItems: "center",
                                            justifyContent: "space-between",
                                            gap: "0.75rem",
                                        }}
                                    >
                                        <div>
                                            <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", flexWrap: "wrap" }}>
                                                <h3 style={{ fontSize: "1rem" }}>{row.label}</h3>
                                                {row.status === "somente_gasto" ? (
                                                    <span className="badge badge-neutral">Somente Gasto</span>
                                                ) : isPaid ? (
                                                    <span className="badge badge-success">Pago</span>
                                                ) : row.status === "atrasado" ? (
                                                    <span className="badge badge-danger">
                                                        Atrasado{row.encargos ? ` (${row.encargos.diasAtraso}d)` : ""}
                                                    </span>
                                                ) : (
                                                    <span className="badge badge-warning">Pendente</span>
                                                )}
                                            </div>
                                            <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)", marginTop: "0.2rem" }}>
                                                {row.status === "somente_gasto"
                                                    ? "Sem aluguel lançado nesta competência"
                                                    : isPaid
                                                        ? `Recebido em ${formatDateBR(row.payment?.pago_em)}`
                                                        : `Vencimento em ${formatDateBR(row.dueDateStr)}`}
                                            </div>
                                            {row.encargos && (row.encargos.multa > 0 || row.encargos.mora > 0) && (
                                                <div className="mono text-danger" style={{ fontSize: "0.76rem", marginTop: "0.2rem" }}>
                                                    Atualizado c/ multa/mora: {formatBRL(row.encargos.totalAtualizado, { hide: hideValues })}
                                                </div>
                                            )}
                                        </div>

                                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                                            {row.status !== "somente_gasto" && (
                                                <div style={{ textAlign: "right", marginRight: "0.35rem" }}>
                                                    <div style={{ fontSize: "0.68rem", color: "var(--text-muted)", textTransform: "uppercase" }}>
                                                        {isPaid ? "Líquido Mês" : "Aluguel"}
                                                    </div>
                                                    <div
                                                        className={`mono ${isPaid ? (row.netProfit < 0 ? "text-danger" : "text-success") : "text-primary"}`}
                                                        style={{ fontSize: "1.08rem", fontWeight: 800 }}
                                                    >
                                                        {formatBRL(isPaid ? row.netProfit : row.rentAmount, { hide: hideValues })}
                                                    </div>
                                                </div>
                                            )}

                                            {rowWhatsUrl && row.status !== "somente_gasto" && (
                                                <a
                                                    href={rowWhatsUrl}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="btn btn-secondary btn-sm"
                                                    title={isPaid ? "Enviar comprovante no WhatsApp" : "Enviar cobrança no WhatsApp"}
                                                >
                                                    <MessageCircle size={14} />
                                                    {isPaid ? "Comprovante" : "Cobrar"}
                                                </a>
                                            )}

                                            {isPaid && row.payment ? (
                                                <button
                                                    type="button"
                                                    onClick={() => setUndoTarget(row.payment!)}
                                                    className="btn btn-secondary btn-sm"
                                                >
                                                    <RotateCcw size={14} /> Estornar
                                                </button>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        openPayModal(
                                                            row.ym,
                                                            row.encargos ? row.encargos.totalAtualizado : Number(imovel.valor_aluguel),
                                                            row.dueDateStr
                                                        )
                                                    }
                                                    className="btn btn-success btn-sm"
                                                >
                                                    <CheckCircle2 size={14} /> Receber
                                                </button>
                                            )}

                                            {row.payment && !isPaid && (
                                                <button
                                                    type="button"
                                                    onClick={() => setDeletePaymentTarget(row.payment!)}
                                                    className="btn btn-ghost btn-sm"
                                                    title="Excluir linha desta competência"
                                                    style={{ color: "var(--danger)", padding: "0.35rem" }}
                                                >
                                                    <Trash2 size={14} />
                                                </button>
                                            )}

                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setEditingExpense(null);
                                                    setExpenseMonthYm(row.ym);
                                                }}
                                                className="btn btn-secondary btn-sm"
                                                title="Adicionar gasto neste mês"
                                            >
                                                <Receipt size={14} /> + Gasto
                                            </button>
                                        </div>
                                    </div>

                                    {row.expenses.length > 0 && (
                                        <div style={{ marginTop: "0.85rem", paddingTop: "0.75rem", borderTop: "1px solid var(--border-subtle)" }}>
                                            <div style={{ fontSize: "0.72rem", fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase", marginBottom: "0.45rem" }}>
                                                Despesas do Mês ({formatBRL(row.totalExpenses, { hide: hideValues })})
                                            </div>
                                            <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem" }}>
                                                {row.expenses.map((exp) => (
                                                    <div
                                                        key={exp.id}
                                                        className="card-subtle"
                                                        style={{
                                                            display: "flex",
                                                            alignItems: "center",
                                                            justifyContent: "space-between",
                                                            padding: "0.55rem 0.75rem",
                                                            gap: "0.5rem",
                                                        }}
                                                    >
                                                        <div style={{ minWidth: 0 }}>
                                                            <span className="badge badge-neutral" style={{ marginRight: "0.45rem" }}>
                                                                {exp.categoria || "Manutenção"}
                                                            </span>
                                                            <span style={{ fontSize: "0.86rem", fontWeight: 500 }}>{exp.descricao}</span>
                                                        </div>
                                                        <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", flexShrink: 0 }}>
                                                            <span className="mono text-danger" style={{ fontWeight: 700, fontSize: "0.88rem" }}>
                                                                -{formatBRL(Number(exp.valor), { hide: hideValues })}
                                                            </span>
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setEditingExpense(exp);
                                                                    setExpenseMonthYm(exp.mes_ref.slice(0, 7));
                                                                }}
                                                                className="btn btn-ghost btn-sm"
                                                                aria-label="Editar gasto"
                                                                style={{ padding: "0.3rem" }}
                                                            >
                                                                <Edit3 size={14} />
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => setDeleteExpenseTarget(exp)}
                                                                className="btn btn-ghost btn-sm"
                                                                aria-label="Excluir gasto"
                                                                style={{ padding: "0.3rem", color: "var(--danger)" }}
                                                            >
                                                                <Trash2 size={14} />
                                                            </button>
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                </article>
                            );
                        })
                    )}
                </div>
            ) : (
                <div className="card" style={{ display: "flex", flexDirection: "column", gap: "1.1rem" }}>
                    <div className="grid-2">
                        <div className="card-subtle">
                            <div className="kpi-label" style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
                                <User size={13} /> Inquilino
                            </div>
                            <div style={{ fontWeight: 700, fontSize: "1rem", marginTop: "0.25rem" }}>
                                {imovel.cliente_nome || "Não informado"}
                            </div>
                        </div>

                        <div className="card-subtle">
                            <div className="kpi-label" style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
                                <Phone size={13} /> Telefone / WhatsApp
                            </div>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: "0.25rem", gap: "0.5rem" }}>
                                <span className="mono" style={{ fontWeight: 700 }}>
                                    {imovel.telefone || "Não cadastrado"}
                                </span>
                                {whatsappUrl && (
                                    <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" className="btn btn-success btn-sm">
                                        WhatsApp <ExternalLink size={13} />
                                    </a>
                                )}
                            </div>
                        </div>

                        <div className="card-subtle">
                            <div className="kpi-label" style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
                                <MapPin size={13} /> Endereço
                            </div>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: "0.25rem", gap: "0.5rem" }}>
                                <span style={{ fontWeight: 600 }}>{imovel.endereco || "Não cadastrado"}</span>
                                {mapsUrl && (
                                    <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">
                                        Mapa <ExternalLink size={13} />
                                    </a>
                                )}
                            </div>
                        </div>

                        <div className="card-subtle">
                            <div className="kpi-label" style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
                                <Calendar size={13} /> Vigência & Reajuste
                            </div>
                            <div className="mono" style={{ fontWeight: 700, marginTop: "0.25rem", fontSize: "0.9rem" }}>
                                {imovel.data_inicio_contrato ? formatDateBR(imovel.data_inicio_contrato) : "—"} →{" "}
                                {imovel.data_fim_contrato ? formatDateBR(imovel.data_fim_contrato) : "Indeterminado"}
                            </div>
                            <div style={{ fontSize: "0.76rem", color: "var(--text-secondary)", marginTop: "0.2rem" }}>
                                Reajuste: {imovel.indice_reajuste || "IPCA"}
                                {(Number(imovel.multa_atraso_pct) > 0 || Number(imovel.juros_mora_dia_pct) > 0) &&
                                    ` · Multa ${imovel.multa_atraso_pct || 0}% + Mora ${imovel.juros_mora_dia_pct || 0}%/dia`}
                            </div>
                        </div>
                    </div>

                    {capRate && imovel.valor_mercado && (
                        <div className="card-subtle" style={{ borderColor: "var(--accent-border)", background: "var(--accent-soft)" }}>
                            <div className="kpi-label" style={{ display: "flex", alignItems: "center", gap: "0.35rem", color: "var(--accent-hover)" }}>
                                <TrendingUp size={13} /> Rentabilidade Real (Cap Rate vs CDI)
                            </div>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: "1.25rem", marginTop: "0.4rem" }}>
                                <div>
                                    <div style={{ fontSize: "0.72rem", color: "var(--text-secondary)" }}>Valor de Mercado</div>
                                    <div className="mono" style={{ fontWeight: 700 }}>{formatBRL(Number(imovel.valor_mercado), { hide: hideValues })}</div>
                                </div>
                                <div>
                                    <div style={{ fontSize: "0.72rem", color: "var(--text-secondary)" }}>Yield Mensal Líq.</div>
                                    <div className="mono text-success" style={{ fontWeight: 700 }}>{capRate.monthlyYieldPct.toFixed(2).replace(".", ",")}% a.m.</div>
                                </div>
                                <div>
                                    <div style={{ fontSize: "0.72rem", color: "var(--text-secondary)" }}>Cap Rate Anual</div>
                                    <div className="mono text-accent" style={{ fontWeight: 800 }}>
                                        {capRate.annualCapRatePct.toFixed(2).replace(".", ",")}% a.a. (CDI: {cdiRef.toFixed(2).replace(".", ",")}%)
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {imovel.observacoes && (
                        <div className="card-subtle">
                            <div className="kpi-label">Observações</div>
                            <p style={{ fontSize: "0.88rem", marginTop: "0.3rem", whiteSpace: "pre-wrap" }}>
                                {imovel.observacoes}
                            </p>
                        </div>
                    )}

                    <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem", paddingTop: "0.5rem", borderTop: "1px solid var(--border-subtle)" }}>
                        <button type="button" onClick={() => setDeletePropOpen(true)} className="btn btn-danger-outline btn-sm">
                            <Trash2 size={15} /> Excluir Imóvel
                        </button>
                        <Link href={`/properties/${imovel.id}/edit`} className="btn btn-primary btn-sm">
                            <Edit3 size={15} /> Editar Contrato
                        </Link>
                    </div>
                </div>
            )}

            {/* Modal Confirmar Recebimento */}
            <Modal
                isOpen={Boolean(payModalTarget)}
                onClose={() => setPayModalTarget(null)}
                title="Confirmar Recebimento de Aluguel"
                subtitle={payModalTarget ? `Competência ${formatMonthYearBR(payModalTarget.mesRef)}` : undefined}
                size="sm"
                disableBackdropClose={paySubmitting}
                footer={
                    <>
                        <button type="button" onClick={() => setPayModalTarget(null)} className="btn btn-secondary" disabled={paySubmitting}>
                            Cancelar
                        </button>
                        <button type="submit" form="confirm-rent-form" className="btn btn-success" disabled={paySubmitting}>
                            <CheckCircle2 size={15} />
                            {paySubmitting ? "Salvando..." : "Confirmar Pagamento"}
                        </button>
                    </>
                }
            >
                <form id="confirm-rent-form" onSubmit={handleConfirmReceive}>
                    {payError && (
                        <div className="card-subtle" style={{ marginBottom: "0.75rem", borderColor: "var(--danger-border)", color: "var(--danger)", fontSize: "0.84rem" }}>
                            {payError}
                        </div>
                    )}
                    <div className="form-group">
                        <label htmlFor="rent-pay-val" className="label">Valor Recebido (R$) *</label>
                        <input
                            id="rent-pay-val"
                            type="text"
                            inputMode="decimal"
                            required
                            value={payValorRaw}
                            onChange={(e) => setPayValorRaw(formatCurrencyInput(e.target.value))}
                            className="input mono"
                        />
                        <p className="field-hint">
                            Você pode ajustar o valor caso tenha havido desconto, reajuste ou multa por atraso.
                        </p>
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                        <label htmlFor="rent-pay-date" className="label">Data do Recebimento *</label>
                        <input
                            id="rent-pay-date"
                            type="date"
                            required
                            value={payDateStr}
                            onChange={(e) => setPayDateStr(e.target.value)}
                            className="input mono"
                        />
                    </div>
                </form>
            </Modal>

            {/* Modal Lançamento Manual de Competência */}
            <Modal
                isOpen={manualMonthOpen}
                onClose={() => setManualMonthOpen(false)}
                title="Lançar Recebimento em Qualquer Mês"
                subtitle="Ideal para registrar adiantamentos ou regularizar meses anteriores."
                size="sm"
                disableBackdropClose={paySubmitting}
                footer={
                    <>
                        <button type="button" onClick={() => setManualMonthOpen(false)} className="btn btn-secondary" disabled={paySubmitting}>
                            Cancelar
                        </button>
                        <button type="submit" form="manual-rent-form" className="btn btn-success" disabled={paySubmitting}>
                            <CheckCircle2 size={15} />
                            {paySubmitting ? "Salvando..." : "Registrar como Pago"}
                        </button>
                    </>
                }
            >
                <form id="manual-rent-form" onSubmit={handleConfirmManualPayment}>
                    {manualError && (
                        <div className="card-subtle" style={{ marginBottom: "0.75rem", borderColor: "var(--danger-border)", color: "var(--danger)", fontSize: "0.84rem" }}>
                            {manualError}
                        </div>
                    )}
                    {manualAlreadyPaid && (
                        <div className="card-subtle" style={{ marginBottom: "0.75rem", borderColor: "var(--warning-border)", background: "var(--warning-soft)", color: "var(--warning)", fontSize: "0.82rem" }}>
                            Atenção: esta competência já está marcada como PAGA. Salvar irá sobrescrever o valor e a data.
                        </div>
                    )}
                    <div className="form-group">
                        <label htmlFor="manual-ym" className="label">Competência (Mês/Ano) *</label>
                        <input
                            id="manual-ym"
                            type="month"
                            required
                            value={manualYm}
                            onChange={(e) => setManualYm(e.target.value)}
                            className="input mono"
                        />
                    </div>
                    <div className="grid-2" style={{ gap: "0.75rem" }}>
                        <div className="form-group" style={{ marginBottom: 0 }}>
                            <label htmlFor="manual-val" className="label">Valor Recebido (R$) *</label>
                            <input
                                id="manual-val"
                                type="text"
                                inputMode="decimal"
                                required
                                value={manualValRaw}
                                onChange={(e) => setManualValRaw(formatCurrencyInput(e.target.value))}
                                className="input mono"
                            />
                        </div>
                        <div className="form-group" style={{ marginBottom: 0 }}>
                            <label htmlFor="manual-date" className="label">Data Recebimento *</label>
                            <input
                                id="manual-date"
                                type="date"
                                required
                                value={manualDateStr}
                                onChange={(e) => setManualDateStr(e.target.value)}
                                className="input mono"
                            />
                        </div>
                    </div>
                </form>
            </Modal>

            <ExpenseModal
                isOpen={Boolean(expenseMonthYm)}
                onClose={() => {
                    setExpenseMonthYm(null);
                    setEditingExpense(null);
                }}
                propertyName={imovel.nome}
                defaultMonthYm={expenseMonthYm || nowBrt.yearMonth}
                initialExpense={editingExpense}
                onSave={async ({ descricao, valor, categoria, mesRef }) => {
                    if (editingExpense) {
                        await atualizarGasto(editingExpense.id, {
                            descricao,
                            valor,
                            categoria,
                            mes_ref: mesRef,
                        });
                    } else {
                        await adicionarGasto({
                            imovel_id: imovel.id,
                            descricao,
                            valor,
                            categoria,
                            mes_ref: mesRef,
                        });
                    }
                }}
            />

            <ConfirmationModal
                isOpen={Boolean(undoTarget)}
                onClose={() => setUndoTarget(null)}
                title="Estornar Recebimento"
                message={`Deseja estornar o aluguel de ${undoTarget ? formatMonthYearBR(undoTarget.mes_referencia) : ""}? Ele voltará para pendente.`}
                confirmText="Sim, Estornar"
                variant="warning"
                isLoading={undoBusy}
                onConfirm={async () => {
                    if (!undoTarget) return;
                    setUndoBusy(true);
                    try {
                        await desfazerPagamentoAluguel(undoTarget.id);
                        setUndoTarget(null);
                    } finally {
                        setUndoBusy(false);
                    }
                }}
            />

            <DeleteConfirmModal
                isOpen={Boolean(deletePaymentTarget)}
                onClose={() => setDeletePaymentTarget(null)}
                title="Excluir Competência"
                message={`Remover a competência pendente ${deletePaymentTarget ? formatMonthYearBR(deletePaymentTarget.mes_referencia) : ""} do histórico deste imóvel?`}
                isDeleting={deleting}
                onConfirm={async () => {
                    if (!deletePaymentTarget) return;
                    setDeleting(true);
                    try {
                        await excluirPagamentoAluguel(deletePaymentTarget.id);
                        setDeletePaymentTarget(null);
                    } finally {
                        setDeleting(false);
                    }
                }}
            />

            <DeleteConfirmModal
                isOpen={Boolean(deleteExpenseTarget)}
                onClose={() => setDeleteExpenseTarget(null)}
                itemName={deleteExpenseTarget?.descricao || "este gasto"}
                isDeleting={deleting}
                onConfirm={async () => {
                    if (!deleteExpenseTarget) return;
                    setDeleting(true);
                    try {
                        await deletarGasto(deleteExpenseTarget.id);
                        setDeleteExpenseTarget(null);
                    } finally {
                        setDeleting(false);
                    }
                }}
            />

            <DeleteConfirmModal
                isOpen={deletePropOpen}
                onClose={() => setDeletePropOpen(false)}
                itemName={imovel.nome}
                description={`Deseja excluir "${imovel.nome}"? Todos os pagamentos e gastos vinculados serão removidos permanentemente.`}
                isDeleting={deleting}
                onConfirm={async () => {
                    setDeleting(true);
                    try {
                        const targetId = imovel.id;
                        router.replace("/properties");
                        await deletarImovel(targetId);
                    } finally {
                        setDeleting(false);
                    }
                }}
            />
        </div>
    );
}

export default function PropertyDetailPage() {
    return (
        <Suspense
            fallback={
                <div className="page-shell">
                    <div className="skeleton" style={{ height: 48, width: 260, marginBottom: 20 }} />
                    <div className="skeleton" style={{ height: 220 }} />
                </div>
            }
        >
            <PropertyDetailContent />
        </Suspense>
    );
}
