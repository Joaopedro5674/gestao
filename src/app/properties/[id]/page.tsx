"use client";

import React, { useMemo, useState } from "react";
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
} from "@/utils/dateBrt";
import {
    formatBRL,
    formatCurrencyInput,
    formatNumberToInput,
    getWhatsAppUrl,
    parseCurrencyInput,
    roundMoney,
} from "@/utils/formatters";
import { getPropertySummary, getRentPaymentStatus } from "@/utils/propertyEngine";
import type { ImovelGasto, ImovelPagamento } from "@/types";

export default function PropertyDetailPage() {
    const params = useParams();
    const router = useRouter();
    const searchParams = useSearchParams();
    const id = String(params?.id || "");

    const {
        imoveis,
        imoveisPagamentos,
        imoveisGastos,
        loading,
        hideValues,
        receberPagamento,
        desfazerPagamentoAluguel,
        adicionarGasto,
        deletarGasto,
        deletarImovel,
    } = useApp();

    const nowBrt = getNowBRT();
    const initialTab = searchParams?.get("tab") === "contrato" ? "contrato" : "financeiro";
    const [activeTab, setActiveTab] = useState<"financeiro" | "contrato">(initialTab);

    // Modais
    const [expenseMonthYm, setExpenseMonthYm] = useState<string | null>(null);
    const [payModalTarget, setPayModalTarget] = useState<{ mesRef: string; defaultVal: number } | null>(null);
    const [payValorRaw, setPayValorRaw] = useState("");
    const [paySubmitting, setPaySubmitting] = useState(false);

    const [undoTarget, setUndoTarget] = useState<ImovelPagamento | null>(null);
    const [deleteExpenseTarget, setDeleteExpenseTarget] = useState<ImovelGasto | null>(null);
    const [deletePropOpen, setDeletePropOpen] = useState(false);
    const [deleting, setDeleting] = useState(false);

    // Lançar competência manual (adiantar/retroagir)
    const [manualMonthOpen, setManualMonthOpen] = useState(false);
    const [manualYm, setManualYm] = useState(nowBrt.yearMonth);
    const [manualValRaw, setManualValRaw] = useState("");

    const imovel = imoveis.find((i) => i.id === id);

    const propSummary = useMemo(() => {
        if (!imovel) return null;
        return getPropertySummary(
            imovel,
            imoveisPagamentos,
            imoveisGastos,
            nowBrt.year,
            nowBrt.yearMonth,
            nowBrt.dateStr
        );
    }, [imovel, imoveisPagamentos, imoveisGastos, nowBrt.year, nowBrt.yearMonth, nowBrt.dateStr]);

    // Lista unificada de todas as competências (meses com pagamento OU com gasto OU mês atual)
    const monthlyLedgers = useMemo(() => {
        if (!imovel) return [];

        const payments = imoveisPagamentos.filter((p) => p.imovel_id === imovel.id);
        const expenses = imoveisGastos.filter((g) => g.imovel_id === imovel.id);

        const ymSet = new Set<string>([nowBrt.yearMonth]);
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
                const check = getRentPaymentStatus(payment, imovel.dia_pagamento, ym, nowBrt.dateStr);
                const isPaid = check.status === "pago";
                const rentAmount = isPaid
                    ? roundMoney(Number(payment?.valor || imovel.valor_aluguel))
                    : roundMoney(Number(imovel.valor_aluguel));
                const netProfit = roundMoney((isPaid ? rentAmount : 0) - totalExpenses);

                return {
                    ym,
                    label: formatMonthYearBR(ym),
                    payment,
                    expenses: monthExpenses,
                    totalExpenses,
                    status: check.status,
                    dueDateStr: check.dueDateStr,
                    rentAmount,
                    netProfit,
                };
            });
    }, [imovel, imoveisPagamentos, imoveisGastos, nowBrt.yearMonth, nowBrt.dateStr]);

    const annualStats = useMemo(() => {
        const yearRows = monthlyLedgers.filter((r) => r.ym.startsWith(`${nowBrt.year}-`));
        const gross = roundMoney(yearRows.reduce((a, r) => a + (r.status === "pago" ? r.rentAmount : 0), 0));
        const expenses = roundMoney(yearRows.reduce((a, r) => a + r.totalExpenses, 0));
        return { gross, expenses, net: roundMoney(gross - expenses) };
    }, [monthlyLedgers, nowBrt.year]);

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

    const primaryBadge = !imovel.ativo ? (
        <span className="badge badge-neutral">Inativo</span>
    ) : propSummary.primaryStatus === "atrasado" ? (
        <span className="badge badge-danger">{propSummary.overdueCount} Atrasado(s)</span>
    ) : propSummary.primaryStatus === "pendente" ? (
        <span className="badge badge-warning">Pendente</span>
    ) : (
        <span className="badge badge-success">Em dia</span>
    );

    const openPayModal = (mesRef: string, defaultVal: number) => {
        setPayModalTarget({ mesRef, defaultVal });
        setPayValorRaw(formatNumberToInput(defaultVal));
    };

    const handleConfirmReceive = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!payModalTarget) return;
        const parsed = parseCurrencyInput(payValorRaw);
        if (parsed <= 0) return;

        setPaySubmitting(true);
        try {
            await receberPagamento(imovel.id, payModalTarget.mesRef, { valor: parsed });
            setPayModalTarget(null);
        } finally {
            setPaySubmitting(false);
        }
    };

    const handleConfirmManualPayment = async (e: React.FormEvent) => {
        e.preventDefault();
        const parsed = parseCurrencyInput(manualValRaw || String(imovel.valor_aluguel));
        if (!manualYm || parsed <= 0) return;

        setPaySubmitting(true);
        try {
            await receberPagamento(imovel.id, manualYm, { valor: parsed });
            setManualMonthOpen(false);
        } finally {
            setPaySubmitting(false);
        }
    };

    return (
        <div className="page-shell">
            {/* Header */}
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
                            setManualMonthOpen(true);
                        }}
                        className="btn btn-success btn-sm"
                    >
                        <Plus size={15} /> Lançar Recebimento
                    </button>
                    <button
                        type="button"
                        onClick={() => setExpenseMonthYm(nowBrt.yearMonth)}
                        className="btn btn-secondary btn-sm"
                    >
                        <Receipt size={15} /> + Gasto
                    </button>
                    <Link href={`/properties/${imovel.id}/edit`} className="btn btn-secondary btn-sm">
                        <Edit3 size={15} /> Editar
                    </Link>
                </div>
            </header>

            {/* KPIs Consolidados do Imóvel */}
            <section className="grid-kpi">
                <div className="kpi-card">
                    <span className="kpi-label">Valor do Aluguel</span>
                    <span className="kpi-value">{formatBRL(Number(imovel.valor_aluguel), { hide: hideValues })}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Recebido ({nowBrt.year})</span>
                    <span className="kpi-value text-success">{formatBRL(annualStats.gross, { hide: hideValues })}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Gastos ({nowBrt.year})</span>
                    <span className="kpi-value text-danger">{formatBRL(annualStats.expenses, { hide: hideValues })}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Lucro Líquido ({nowBrt.year})</span>
                    <span className={`kpi-value ${annualStats.net < 0 ? "text-danger" : "text-primary"}`}>
                        {formatBRL(annualStats.net, { hide: hideValues })}
                    </span>
                </div>
            </section>

            {/* Abas: Financeiro & Contrato */}
            <div style={{ marginBottom: "1.25rem" }}>
                <div className="tabs-bar">
                    <button
                        type="button"
                        onClick={() => setActiveTab("financeiro")}
                        className={`tab-btn ${activeTab === "financeiro" ? "tab-btn-active" : ""}`}
                    >
                        <Receipt size={15} />
                        Financeiro & Competências
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab("contrato")}
                        className={`tab-btn ${activeTab === "contrato" ? "tab-btn-active" : ""}`}
                    >
                        <FileText size={15} />
                        Dados do Contrato
                    </button>
                </div>
            </div>

            {activeTab === "financeiro" ? (
                <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
                    {monthlyLedgers.map((row) => {
                        const isPaid = row.status === "pago";
                        const isOverdue = row.status === "atrasado";

                        return (
                            <article
                                key={row.ym}
                                className="card"
                                style={{
                                    borderColor: isOverdue
                                        ? "var(--danger-border)"
                                        : isPaid
                                            ? "var(--success-border)"
                                            : "var(--border-default)",
                                }}
                            >
                                <div
                                    style={{
                                        display: "flex",
                                        flexWrap: "wrap",
                                        alignItems: "center",
                                        justifyContent: "space-between",
                                        gap: "0.85rem",
                                    }}
                                >
                                    <div>
                                        <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", flexWrap: "wrap" }}>
                                            <h3 style={{ fontSize: "1.02rem" }}>{row.label}</h3>
                                            <span
                                                className={`badge ${
                                                    isPaid
                                                        ? "badge-success"
                                                        : isOverdue
                                                            ? "badge-danger"
                                                            : "badge-warning"
                                                }`}
                                            >
                                                {isPaid ? "Pago" : isOverdue ? "Atrasado" : "A vencer"}
                                            </span>
                                        </div>
                                        <div style={{ fontSize: "0.8rem", color: "var(--text-secondary)", marginTop: "0.25rem" }}>
                                            Vencimento: <span className="mono">{formatDateBR(row.dueDateStr)}</span>
                                            {isPaid && row.payment?.pago_em && (
                                                <>
                                                    {" · "}Pago em <span className="mono text-success">{formatDateBR(row.payment.pago_em)}</span>
                                                </>
                                            )}
                                        </div>
                                    </div>

                                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" }}>
                                        <button
                                            type="button"
                                            onClick={() => setExpenseMonthYm(row.ym)}
                                            className="btn btn-secondary btn-sm"
                                        >
                                            <Receipt size={14} /> + Gasto
                                        </button>

                                        {isPaid && row.payment ? (
                                            <button
                                                type="button"
                                                onClick={() => setUndoTarget(row.payment!)}
                                                className="btn btn-ghost btn-sm"
                                                title="Estornar pagamento"
                                            >
                                                <RotateCcw size={14} /> Estornar
                                            </button>
                                        ) : (
                                            <button
                                                type="button"
                                                onClick={() => openPayModal(row.ym, row.rentAmount)}
                                                className="btn btn-success btn-sm"
                                            >
                                                <CheckCircle2 size={14} /> Receber
                                            </button>
                                        )}
                                    </div>
                                </div>

                                {/* Resumo Financeiro da Competência */}
                                <div
                                    className="grid-3"
                                    style={{
                                        marginTop: "0.9rem",
                                        padding: "0.75rem",
                                        background: "var(--bg-surface-subtle)",
                                        border: "1px solid var(--border-subtle)",
                                        borderRadius: "var(--radius-md)",
                                        gap: "0.65rem",
                                    }}
                                >
                                    <div>
                                        <div style={{ fontSize: "0.7rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700 }}>
                                            Aluguel
                                        </div>
                                        <div className="mono" style={{ fontWeight: 700, fontSize: "0.95rem" }}>
                                            {formatBRL(row.rentAmount, { hide: hideValues })}
                                        </div>
                                    </div>
                                    <div>
                                        <div style={{ fontSize: "0.7rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700 }}>
                                            Gastos ({row.expenses.length})
                                        </div>
                                        <div className="mono text-danger" style={{ fontWeight: 700, fontSize: "0.95rem" }}>
                                            -{formatBRL(row.totalExpenses, { hide: hideValues })}
                                        </div>
                                    </div>
                                    <div>
                                        <div style={{ fontSize: "0.7rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700 }}>
                                            Lucro Líquido
                                        </div>
                                        <div
                                            className={`mono ${row.netProfit < 0 ? "text-danger" : isPaid ? "text-success" : "text-secondary"}`}
                                            style={{ fontWeight: 800, fontSize: "0.95rem" }}
                                        >
                                            {formatBRL(row.netProfit, { hide: hideValues })}
                                        </div>
                                    </div>
                                </div>

                                {/* Lista de Gastos do Mês com Exclusão */}
                                {row.expenses.length > 0 && (
                                    <div style={{ marginTop: "0.8rem", display: "flex", flexDirection: "column", gap: "0.45rem" }}>
                                        {row.expenses.map((g) => (
                                            <div
                                                key={g.id}
                                                style={{
                                                    display: "flex",
                                                    alignItems: "center",
                                                    justifyContent: "space-between",
                                                    gap: "0.75rem",
                                                    padding: "0.55rem 0.8rem",
                                                    borderRadius: "0.6rem",
                                                    background: "rgba(248, 113, 113, 0.06)",
                                                    border: "1px solid var(--danger-border)",
                                                }}
                                            >
                                                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                                                    {g.categoria && <span className="badge badge-neutral">{g.categoria}</span>}
                                                    <span style={{ fontSize: "0.86rem", fontWeight: 500 }}>{g.descricao}</span>
                                                </div>
                                                <div style={{ display: "flex", alignItems: "center", gap: "0.65rem" }}>
                                                    <span className="mono text-danger" style={{ fontWeight: 700, fontSize: "0.86rem" }}>
                                                        -{formatBRL(Number(g.valor), { hide: hideValues })}
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => setDeleteExpenseTarget(g)}
                                                        className="btn btn-ghost btn-sm"
                                                        aria-label={`Excluir gasto ${g.descricao}`}
                                                        style={{ padding: "0.3rem", color: "var(--danger)" }}
                                                    >
                                                        <Trash2 size={14} />
                                                    </button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </article>
                        );
                    })}
                </div>
            ) : (
                <div className="card" style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
                    <div className="grid-2">
                        <div className="card-subtle">
                            <div className="kpi-label">
                                <span>Locatário</span>
                                <User size={14} />
                            </div>
                            <div style={{ fontWeight: 700, fontSize: "1rem", marginTop: "0.3rem" }}>
                                {imovel.cliente_nome || "Não informado"}
                            </div>
                        </div>

                        <div className="card-subtle">
                            <div className="kpi-label">
                                <span>Telefone / WhatsApp</span>
                                <Phone size={14} />
                            </div>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: "0.3rem", gap: "0.5rem" }}>
                                <span className="mono" style={{ fontWeight: 600 }}>
                                    {imovel.telefone || "Não informado"}
                                </span>
                                {whatsappUrl && (
                                    <a
                                        href={whatsappUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="btn btn-success btn-sm"
                                    >
                                        WhatsApp <ExternalLink size={13} />
                                    </a>
                                )}
                            </div>
                        </div>

                        <div className="card-subtle">
                            <div className="kpi-label">
                                <span>Endereço</span>
                                <MapPin size={14} />
                            </div>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: "0.3rem", gap: "0.5rem" }}>
                                <span style={{ fontSize: "0.92rem" }}>{imovel.endereco || "Não informado"}</span>
                                {mapsUrl && (
                                    <a
                                        href={mapsUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="btn btn-secondary btn-sm"
                                    >
                                        Mapa <ExternalLink size={13} />
                                    </a>
                                )}
                            </div>
                        </div>

                        <div className="card-subtle">
                            <div className="kpi-label">
                                <span>Início do Contrato</span>
                                <Calendar size={14} />
                            </div>
                            <div className="mono" style={{ fontWeight: 600, marginTop: "0.3rem" }}>
                                {imovel.data_inicio_contrato
                                    ? formatDateBR(imovel.data_inicio_contrato)
                                    : "Não informado (edite para definir)"}
                            </div>
                        </div>
                    </div>

                    {imovel.observacoes && (
                        <div className="card-subtle">
                            <div className="kpi-label">Observações & Cláusulas</div>
                            <p style={{ marginTop: "0.35rem", fontSize: "0.9rem", color: "var(--text-primary)", whiteSpace: "pre-wrap" }}>
                                {imovel.observacoes}
                            </p>
                        </div>
                    )}

                    <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "0.75rem", paddingTop: "0.5rem" }}>
                        <button
                            type="button"
                            onClick={() => setDeletePropOpen(true)}
                            className="btn btn-danger-outline btn-sm"
                        >
                            <Trash2 size={15} /> Excluir Imóvel
                        </button>
                        <Link href={`/properties/${imovel.id}/edit`} className="btn btn-primary btn-sm">
                            <Edit3 size={15} /> Editar Dados do Contrato
                        </Link>
                    </div>
                </div>
            )}

            {/* Modal Confirmar Recebimento (com valor ajustável!) */}
            <Modal
                isOpen={Boolean(payModalTarget)}
                onClose={() => setPayModalTarget(null)}
                title="Confirmar Recebimento de Aluguel"
                subtitle={payModalTarget ? `Competência ${formatMonthYearBR(payModalTarget.mesRef)}` : ""}
                size="sm"
                footer={
                    <>
                        <button type="button" onClick={() => setPayModalTarget(null)} className="btn btn-secondary" disabled={paySubmitting}>
                            Cancelar
                        </button>
                        <button type="submit" form="confirm-rent-form" className="btn btn-success" disabled={paySubmitting}>
                            <CheckCircle2 size={15} />
                            {paySubmitting ? "Confirmando..." : "Confirmar Pagamento"}
                        </button>
                    </>
                }
            >
                <form id="confirm-rent-form" onSubmit={handleConfirmReceive}>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                        <label htmlFor="rent-receive-val" className="label">
                            Valor Efetivamente Recebido (R$)
                        </label>
                        <input
                            id="rent-receive-val"
                            type="text"
                            inputMode="decimal"
                            required
                            value={payValorRaw}
                            onChange={(e) => setPayValorRaw(formatCurrencyInput(e.target.value))}
                            className="input mono"
                        />
                        <p style={{ fontSize: "0.76rem", color: "var(--text-muted)", marginTop: "0.35rem" }}>
                            Você pode ajustar caso haja multa, desconto ou pagamento parcial.
                        </p>
                    </div>
                </form>
            </Modal>

            {/* Modal Lançamento Manual de Mês */}
            <Modal
                isOpen={manualMonthOpen}
                onClose={() => setManualMonthOpen(false)}
                title="Lançar Recebimento Manual"
                subtitle="Registre um aluguel adiantado ou retroativo em qualquer mês."
                size="sm"
                footer={
                    <>
                        <button type="button" onClick={() => setManualMonthOpen(false)} className="btn btn-secondary" disabled={paySubmitting}>
                            Cancelar
                        </button>
                        <button type="submit" form="manual-rent-form" className="btn btn-success" disabled={paySubmitting}>
                            {paySubmitting ? "Salvando..." : "Registrar como Pago"}
                        </button>
                    </>
                }
            >
                <form id="manual-rent-form" onSubmit={handleConfirmManualPayment}>
                    <div className="form-group">
                        <label htmlFor="manual-ym" className="label">Mês de Competência</label>
                        <input
                            id="manual-ym"
                            type="month"
                            required
                            value={manualYm}
                            onChange={(e) => setManualYm(e.target.value)}
                            className="input mono"
                        />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                        <label htmlFor="manual-val" className="label">Valor Recebido (R$)</label>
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
                </form>
            </Modal>

            {/* Modal de Gastos */}
            <ExpenseModal
                isOpen={Boolean(expenseMonthYm)}
                onClose={() => setExpenseMonthYm(null)}
                propertyName={imovel.nome}
                defaultMonthYm={expenseMonthYm || nowBrt.yearMonth}
                onSave={async ({ descricao, valor, categoria, mesRef }) => {
                    await adicionarGasto({
                        imovel_id: imovel.id,
                        descricao,
                        valor,
                        categoria,
                        mes_ref: mesRef,
                    });
                }}
            />

            {/* Confirmar Estorno */}
            <ConfirmationModal
                isOpen={Boolean(undoTarget)}
                onClose={() => setUndoTarget(null)}
                title="Estornar Pagamento"
                description={`Deseja estornar o pagamento de ${undoTarget ? formatMonthYearBR(undoTarget.mes_referencia) : ""}? Ele voltará para o status pendente/atrasado.`}
                confirmText="Sim, Estornar"
                type="warning"
                onConfirm={async () => {
                    if (!undoTarget) return;
                    await desfazerPagamentoAluguel(undoTarget.id);
                    setUndoTarget(null);
                }}
            />

            {/* Confirmar Exclusão de Gasto */}
            <DeleteConfirmModal
                isOpen={Boolean(deleteExpenseTarget)}
                onClose={() => setDeleteExpenseTarget(null)}
                title="Excluir Gasto"
                itemName={deleteExpenseTarget?.descricao}
                onConfirm={async () => {
                    if (!deleteExpenseTarget) return;
                    await deletarGasto(deleteExpenseTarget.id);
                    setDeleteExpenseTarget(null);
                }}
            />

            {/* Confirmar Exclusão do Imóvel */}
            <DeleteConfirmModal
                isOpen={deletePropOpen}
                onClose={() => setDeletePropOpen(false)}
                title="Excluir Imóvel"
                itemName={imovel.nome}
                isDeleting={deleting}
                onConfirm={async () => {
                    setDeleting(true);
                    try {
                        await deletarImovel(imovel.id);
                        router.replace("/properties");
                    } finally {
                        setDeleting(false);
                    }
                }}
            />
        </div>
    );
}
