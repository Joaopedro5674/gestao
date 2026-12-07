"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
    ArrowLeft,
    Banknote,
    Edit3,
    Trash2,
    CheckCircle2,
    RotateCcw,
    Phone,
    ExternalLink,
    Eye,
    EyeOff,
    CreditCard,
    FileCheck,
} from "lucide-react";
import { useApp } from "@/context/AppContext";
import ConfirmationModal from "@/components/ConfirmationModal";
import DeleteConfirmModal from "@/components/DeleteConfirmModal";
import {
    formatDateBR,
    formatLocalDateISO,
    formatMonthYearBR,
    getTodayBRT,
} from "@/utils/dateBrt";
import { formatBRL, getWhatsAppUrl } from "@/utils/formatters";
import { calcularVencimentoParcela, getLoanStatusSummary } from "@/utils/loanEngine";
import type { EmprestimoMes } from "@/types";

export default function LoanDetailPage() {
    const params = useParams();
    const router = useRouter();
    const id = String(params?.id || "");

    const {
        emprestimos,
        emprestimosMeses,
        nisCalendar,
        loading,
        hideValues,
        marcarEmprestimoPago,
        desfazerPagamentoEmprestimo,
        deletarEmprestimo,
        pagarParcelaJuros,
        desfazerParcelaJuros,
    } = useApp();

    const todayStr = getTodayBRT();
    const [showPass, setShowPass] = useState(false);
    const [parcelTab, setParcelTab] = useState<"pendentes" | "pagas">("pendentes");
    const [finishOpen, setFinishOpen] = useState(false);
    const [reopenOpen, setReopenOpen] = useState(false);
    const [deleteOpen, setDeleteOpen] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [payingParcelId, setPayingParcelId] = useState<string | null>(null);
    const [undoParcelTarget, setUndoParcelTarget] = useState<EmprestimoMes | null>(null);
    const [suggestFinishOpen, setSuggestFinishOpen] = useState(false);

    const emp = emprestimos.find((e) => e.id === id);

    const summary = useMemo(() => {
        if (!emp) return null;
        return getLoanStatusSummary(emp, emprestimosMeses, nisCalendar, todayStr);
    }, [emp, emprestimosMeses, nisCalendar, todayStr]);

    const parcelas = useMemo(() => {
        if (!emp) return [];
        return emprestimosMeses
            .filter((m) => m.emprestimo_id === emp.id)
            .map((m) => {
                const dueObj = calcularVencimentoParcela(emp, m.mes_referencia, nisCalendar, m.data_vencimento);
                const dueDateStr = formatLocalDateISO(dueObj);
                const isOverdue = !m.pago && dueDateStr < todayStr;
                const isToday = !m.pago && dueDateStr === todayStr;
                return { ...m, dueDateStr, isOverdue, isToday };
            })
            .sort((a, b) => a.dueDateStr.localeCompare(b.dueDateStr));
    }, [emp, emprestimosMeses, nisCalendar, todayStr]);

    if (loading) {
        return (
            <div className="page-shell">
                <div className="skeleton" style={{ height: 48, width: 260, marginBottom: 20 }} />
                <div className="skeleton" style={{ height: 220 }} />
            </div>
        );
    }

    if (!emp || !summary) {
        return (
            <div className="page-shell page-shell-narrow">
                <div className="empty-state">
                    <div className="empty-state-icon">
                        <Banknote size={22} />
                    </div>
                    <div style={{ fontWeight: 700 }}>Empréstimo não encontrado</div>
                    <Link href="/loans" className="btn btn-primary btn-sm" style={{ marginTop: "0.5rem" }}>
                        <ArrowLeft size={15} /> Voltar para Empréstimos
                    </Link>
                </div>
            </div>
        );
    }

    const isCartao = emp.tipo === "cartao";
    const pendingParcels = parcelas.filter((p) => !p.pago);
    const paidParcels = parcelas.filter((p) => p.pago);
    const whatsappUrl = getWhatsAppUrl(
        emp.telefone,
        `Olá ${emp.cliente_nome}, tudo bem? Referente ao nosso contrato.`
    );

    const handlePayParcel = async (parcelaId: string) => {
        setPayingParcelId(parcelaId);
        try {
            await pagarParcelaJuros(parcelaId);
            // Se era a última parcela pendente de um Cartão, sugere finalizar o contrato
            if (isCartao && pendingParcels.length === 1 && !summary.isPaid) {
                setSuggestFinishOpen(true);
            }
        } finally {
            setPayingParcelId(null);
        }
    };

    const progressPct =
        summary.totalContractAmount > 0
            ? Math.min(100, Math.round((summary.paidAmount / summary.totalContractAmount) * 100))
            : 0;

    return (
        <div className="page-shell">
            {/* Header com TODAS as ações */}
            <header className="page-header">
                <div>
                    <Link
                        href="/loans"
                        style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.35rem",
                            fontSize: "0.8rem",
                            color: "var(--text-secondary)",
                            marginBottom: "0.4rem",
                        }}
                    >
                        <ArrowLeft size={14} /> Voltar para Empréstimos
                    </Link>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
                        <h1>{emp.cliente_nome}</h1>
                        <span
                            className={`badge ${
                                summary.isPaid
                                    ? "badge-success"
                                    : summary.isOverdue
                                        ? "badge-danger"
                                        : "badge-accent"
                            }`}
                        >
                            {summary.isPaid ? "Quitado" : summary.isOverdue ? "Vencido" : "Em Dia"}
                        </span>
                        <span className={`badge ${isCartao ? "badge-violet" : "badge-neutral"}`}>
                            {isCartao ? `Cartão · NIS ${emp.cartao_final_nis}` : emp.cobranca_mensal ? "Juros Mensais" : "Pagamento Único"}
                        </span>
                    </div>
                    <p className="page-subtitle">
                        Taxa: <span className="mono text-primary">{Number(emp.juros_mensal).toFixed(2).replace(".", ",")}% a.m.</span> ·{" "}
                        {emp.dias_contratados} dias contratados
                    </p>
                </div>

                <div className="header-actions">
                    {whatsappUrl && (
                        <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">
                            <Phone size={14} /> WhatsApp <ExternalLink size={12} />
                        </a>
                    )}
                    {!summary.isPaid ? (
                        <>
                            <Link href={`/loans/${emp.id}/edit`} className="btn btn-secondary btn-sm">
                                <Edit3 size={14} /> Editar
                            </Link>
                            <button type="button" onClick={() => setFinishOpen(true)} className="btn btn-success btn-sm">
                                <CheckCircle2 size={14} /> Quitar Contrato
                            </button>
                        </>
                    ) : (
                        <button type="button" onClick={() => setReopenOpen(true)} className="btn btn-secondary btn-sm">
                            <RotateCcw size={14} /> Reabrir Contrato
                        </button>
                    )}
                    <button type="button" onClick={() => setDeleteOpen(true)} className="btn btn-danger-outline btn-sm">
                        <Trash2 size={14} /> Apagar
                    </button>
                </div>
            </header>

            {/* KPIs Financeiros Reais */}
            <section className="grid-kpi">
                <div className="kpi-card">
                    <span className="kpi-label">Valor Emprestado</span>
                    <span className="kpi-value">{formatBRL(Number(emp.valor_emprestado), { hide: hideValues })}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Lucro Contratado</span>
                    <span className={`kpi-value ${summary.profitAmount < 0 ? "text-danger" : "text-success"}`}>
                        {formatBRL(summary.profitAmount, { hide: hideValues, showSign: true })}
                    </span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Já Recebido</span>
                    <span className="kpi-value text-info">{formatBRL(summary.paidAmount, { hide: hideValues })}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Saldo Restante</span>
                    <span className="kpi-value text-warning">{formatBRL(summary.remainingAmount, { hide: hideValues })}</span>
                </div>
            </section>

            {/* Barra de Progresso + Timeline */}
            <section className="card" style={{ marginBottom: "1.25rem", display: "flex", flexDirection: "column", gap: "1rem" }}>
                <div>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.82rem", marginBottom: "0.45rem" }}>
                        <span className="text-secondary">
                            Amortização / Progresso do Contrato ({formatBRL(summary.paidAmount, { hide: hideValues })} de{" "}
                            {formatBRL(summary.totalContractAmount, { hide: hideValues })})
                        </span>
                        <span className="mono text-primary" style={{ fontWeight: 700 }}>
                            {progressPct}%
                        </span>
                    </div>
                    <div className="progress-bar" style={{ height: 8 }}>
                        <div className="progress-fill" style={{ width: `${progressPct}%` }} />
                    </div>
                </div>

                {/* Timeline horizontal limpa */}
                <div
                    style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                        gap: "0.75rem",
                    }}
                >
                    <div className="card-subtle">
                        <div className="kpi-label">Início</div>
                        <div className="mono" style={{ fontWeight: 700, marginTop: "0.2rem" }}>
                            {formatDateBR(emp.data_inicio)}
                        </div>
                    </div>
                    <div className="card-subtle">
                        <div className="kpi-label">Vencimento Final</div>
                        <div
                            className={`mono ${summary.isOverdue ? "text-danger" : "text-primary"}`}
                            style={{ fontWeight: 700, marginTop: "0.2rem" }}
                        >
                            {formatDateBR(emp.data_fim)}
                        </div>
                    </div>
                    {emp.data_pagamento && (
                        <div className="card-subtle" style={{ borderColor: "var(--success-border)" }}>
                            <div className="kpi-label">Quitado Em</div>
                            <div className="mono text-success" style={{ fontWeight: 700, marginTop: "0.2rem" }}>
                                {formatDateBR(emp.data_pagamento)}
                            </div>
                        </div>
                    )}
                    {emp.telefone && (
                        <div className="card-subtle">
                            <div className="kpi-label">Telefone</div>
                            <div className="mono" style={{ fontWeight: 600, marginTop: "0.2rem" }}>
                                {emp.telefone}
                            </div>
                        </div>
                    )}
                </div>

                {/* Dados extras: Cartão, Cheque, Observações */}
                {isCartao && (
                    <div
                        className="card-subtle"
                        style={{
                            background: "var(--violet-soft)",
                            borderColor: "var(--violet-border)",
                            display: "flex",
                            flexWrap: "wrap",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: "0.85rem",
                        }}
                    >
                        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                            <CreditCard size={18} style={{ color: "var(--violet)" }} />
                            <div>
                                <div style={{ fontWeight: 700, fontSize: "0.9rem" }}>
                                    Retirada Mensal: {formatBRL(Number(emp.cartao_valor_retirada || 0), { hide: hideValues })} × {emp.cartao_quantidade_meses} meses
                                </div>
                                <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                                    NIS Final {emp.cartao_final_nis} · Dia padrão {nisCalendar[emp.cartao_final_nis ?? 1] ?? 20}
                                </div>
                            </div>
                        </div>

                        {emp.cartao_senha && (
                            <button
                                type="button"
                                onClick={() => setShowPass((p) => !p)}
                                className="btn btn-secondary btn-sm"
                            >
                                Senha: <span className="mono">{showPass ? emp.cartao_senha : "••••"}</span>
                                {showPass ? <EyeOff size={14} /> : <Eye size={14} />}
                            </button>
                        )}
                    </div>
                )}

                {(emp.numero_cheque || emp.observacoes) && (
                    <div className="card-subtle" style={{ display: "flex", flexWrap: "wrap", gap: "0.85rem", alignItems: "center" }}>
                        {emp.numero_cheque && (
                            <span className="badge badge-neutral mono">
                                <FileCheck size={13} /> Cheque #{emp.numero_cheque}
                            </span>
                        )}
                        {emp.observacoes && (
                            <span style={{ fontSize: "0.86rem", color: "var(--text-secondary)" }}>
                                {emp.observacoes}
                            </span>
                        )}
                    </div>
                )}
            </section>

            {/* Cronograma de Parcelas (Pendentes + Pagas com Estorno!) */}
            {parcelas.length > 0 && (
                <section className="card">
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
                        <h2 style={{ fontSize: "1.05rem" }}>
                            {isCartao ? "Cronograma de Retiradas (NIS)" : "Parcelas de Juros Mensais"}
                        </h2>

                        <div className="tabs-bar">
                            <button
                                type="button"
                                onClick={() => setParcelTab("pendentes")}
                                className={`tab-btn ${parcelTab === "pendentes" ? "tab-btn-active" : ""}`}
                            >
                                Pendentes ({pendingParcels.length})
                            </button>
                            <button
                                type="button"
                                onClick={() => setParcelTab("pagas")}
                                className={`tab-btn ${parcelTab === "pagas" ? "tab-btn-active" : ""}`}
                            >
                                Pagas ({paidParcels.length})
                            </button>
                        </div>
                    </div>

                    {parcelTab === "pendentes" ? (
                        pendingParcels.length === 0 ? (
                            <div className="empty-state" style={{ padding: "1.75rem 1rem" }}>
                                <div className="empty-state-icon" style={{ color: "var(--success)" }}>
                                    <CheckCircle2 size={20} />
                                </div>
                                <div style={{ fontWeight: 600 }}>Todas as parcelas foram recebidas!</div>
                                {!summary.isPaid && (
                                    <button
                                        type="button"
                                        onClick={() => setFinishOpen(true)}
                                        className="btn btn-success btn-sm"
                                        style={{ marginTop: "0.35rem" }}
                                    >
                                        Finalizar Contrato Agora
                                    </button>
                                )}
                            </div>
                        ) : (
                            <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
                                {pendingParcels.map((p) => (
                                    <div
                                        key={p.id}
                                        className="card-subtle"
                                        style={{
                                            display: "flex",
                                            flexWrap: "wrap",
                                            alignItems: "center",
                                            justifyContent: "space-between",
                                            gap: "0.75rem",
                                            borderColor: p.isOverdue
                                                ? "var(--danger-border)"
                                                : p.isToday
                                                    ? "var(--warning-border)"
                                                    : "var(--border-subtle)",
                                        }}
                                    >
                                        <div>
                                            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                                                <strong style={{ fontSize: "0.94rem" }}>{formatMonthYearBR(p.mes_referencia)}</strong>
                                                <span
                                                    className={`badge ${
                                                        p.isOverdue
                                                            ? "badge-danger"
                                                            : p.isToday
                                                                ? "badge-warning"
                                                                : "badge-neutral"
                                                    }`}
                                                >
                                                    {p.isOverdue ? "Atrasada" : p.isToday ? "Vence Hoje" : "A vencer"}
                                                </span>
                                            </div>
                                            <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)", marginTop: "0.2rem" }}>
                                                Vencimento exato: <span className="mono">{formatDateBR(p.dueDateStr)}</span>
                                            </div>
                                        </div>

                                        <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
                                            <span className="mono" style={{ fontWeight: 800, fontSize: "0.98rem" }}>
                                                {formatBRL(Number(p.valor_juros), { hide: hideValues })}
                                            </span>
                                            <button
                                                type="button"
                                                disabled={payingParcelId === p.id}
                                                onClick={() => void handlePayParcel(p.id)}
                                                className="btn btn-success btn-sm"
                                            >
                                                <CheckCircle2 size={14} />
                                                {payingParcelId === p.id
                                                    ? "Confirmando..."
                                                    : isCartao
                                                        ? "Confirmar Retirada"
                                                        : "Receber Juros"}
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )
                    ) : paidParcels.length === 0 ? (
                        <div className="empty-state" style={{ padding: "1.75rem 1rem" }}>
                            <div style={{ fontWeight: 600 }}>Nenhuma parcela paga ainda</div>
                        </div>
                    ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
                            {paidParcels.map((p) => (
                                <div
                                    key={p.id}
                                    className="card-subtle"
                                    style={{
                                        display: "flex",
                                        flexWrap: "wrap",
                                        alignItems: "center",
                                        justifyContent: "space-between",
                                        gap: "0.75rem",
                                        borderColor: "var(--success-border)",
                                    }}
                                >
                                    <div>
                                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                                            <strong style={{ fontSize: "0.94rem" }}>{formatMonthYearBR(p.mes_referencia)}</strong>
                                            <span className="badge badge-success">Recebida</span>
                                        </div>
                                        <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)", marginTop: "0.2rem" }}>
                                            Venc. <span className="mono">{formatDateBR(p.dueDateStr)}</span>
                                            {p.pago_em && (
                                                <>
                                                    {" · "}Pago em <span className="mono text-success">{formatDateBR(p.pago_em)}</span>
                                                </>
                                            )}
                                        </div>
                                    </div>

                                    <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
                                        <span className="mono text-success" style={{ fontWeight: 700 }}>
                                            {formatBRL(Number(p.valor_juros), { hide: hideValues })}
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => setUndoParcelTarget(p)}
                                            className="btn btn-ghost btn-sm"
                                        >
                                            <RotateCcw size={14} /> Estornar
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </section>
            )}

            {/* Modais de Confirmação */}
            <ConfirmationModal
                isOpen={finishOpen}
                onClose={() => setFinishOpen(false)}
                title="Quitar Contrato"
                description={`Confirmar o recebimento total e encerramento do contrato de ${emp.cliente_nome}?`}
                confirmText="Confirmar Quitação"
                type="success"
                onConfirm={async () => {
                    await marcarEmprestimoPago(emp.id);
                    setFinishOpen(false);
                }}
            />

            <ConfirmationModal
                isOpen={suggestFinishOpen}
                onClose={() => setSuggestFinishOpen(false)}
                title="Todas as Retiradas Concluídas!"
                description={`Você acabou de confirmar a última retirada do cartão de ${emp.cliente_nome}. Deseja marcar o contrato inteiro como Quitado agora?`}
                confirmText="Sim, Finalizar Contrato"
                cancelText="Deixar Ativo"
                type="success"
                onConfirm={async () => {
                    await marcarEmprestimoPago(emp.id);
                    setSuggestFinishOpen(false);
                }}
            />

            <ConfirmationModal
                isOpen={reopenOpen}
                onClose={() => setReopenOpen(false)}
                title="Reabrir Contrato"
                description={`Deseja reabrir o contrato de ${emp.cliente_nome} para o status Ativo?`}
                confirmText="Reabrir"
                type="warning"
                onConfirm={async () => {
                    await desfazerPagamentoEmprestimo(emp.id);
                    setReopenOpen(false);
                }}
            />

            <ConfirmationModal
                isOpen={Boolean(undoParcelTarget)}
                onClose={() => setUndoParcelTarget(null)}
                title="Estornar Parcela"
                description={`Deseja estornar a parcela de ${undoParcelTarget ? formatMonthYearBR(undoParcelTarget.mes_referencia) : ""} para Pendente?`}
                confirmText="Estornar"
                type="warning"
                onConfirm={async () => {
                    if (!undoParcelTarget) return;
                    await desfazerParcelaJuros(undoParcelTarget.id);
                    setUndoParcelTarget(null);
                }}
            />

            <DeleteConfirmModal
                isOpen={deleteOpen}
                onClose={() => setDeleteOpen(false)}
                itemName={emp.cliente_nome}
                isDeleting={deleting}
                onConfirm={async () => {
                    setDeleting(true);
                    try {
                        await deletarEmprestimo(emp.id);
                        router.replace("/loans");
                    } finally {
                        setDeleting(false);
                    }
                }}
            />
        </div>
    );
}
