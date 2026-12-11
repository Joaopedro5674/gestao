"use client";

import React, { useMemo, useState } from "react";
import { ArrowDownLeft, RotateCcw } from "lucide-react";
import { authFetch } from "@/lib/authFetch";
import { useToast } from "@/components/ToastProvider";
import ConfirmationModal from "@/components/ConfirmationModal";
import { formatBRL, roundMoney } from "@/utils/formatters";
import { formatDateBR } from "@/utils/dateBrt";
import type { CapitalWithdrawalHistoryItem } from "./types";

interface WithdrawalsTabProps {
    withdrawals: CapitalWithdrawalHistoryItem[];
    loading?: boolean;
    hideValues: boolean;
    onSuccessRefresh: () => Promise<void>;
}

export default function WithdrawalsTab({
    withdrawals,
    loading = false,
    hideValues,
    onSuccessRefresh,
}: WithdrawalsTabProps) {
    const { showToast } = useToast();
    const [bankFilter, setBankFilter] = useState<string>("ALL");
    const [undoTarget, setUndoTarget] = useState<CapitalWithdrawalHistoryItem | null>(null);

    const bankOptions = useMemo(() => {
        const names = new Set<string>();
        for (const w of withdrawals) {
            if (w.bank_name) names.add(w.bank_name);
        }
        return Array.from(names).sort((a, b) => a.localeCompare(b, "pt-BR"));
    }, [withdrawals]);

    const visible = useMemo(() => {
        if (bankFilter === "ALL") return withdrawals;
        return withdrawals.filter((w) => w.bank_name === bankFilter);
    }, [withdrawals, bankFilter]);

    const totals = useMemo(() => {
        return {
            net: roundMoney(visible.reduce((a, w) => a + Number(w.net_received || 0), 0)),
            grossYield: roundMoney(visible.reduce((a, w) => a + Number(w.gross_yield_realized || 0), 0)),
            taxes: roundMoney(visible.reduce((a, w) => a + Number(w.iof_paid || 0) + Number(w.ir_paid || 0), 0)),
        };
    }, [visible]);

    const handleReverseWithdrawal = async () => {
        if (!undoTarget) return;
        const res = await authFetch(`/api/capital/withdrawals?id=${encodeURIComponent(undoTarget.id)}`, {
            method: "DELETE",
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            showToast(data.error || "Não foi possível estornar o resgate.", "error");
            return;
        }
        showToast("Resgate estornado e principal devolvido ao lote!", "success");
        setUndoTarget(null);
        await onSuccessRefresh();
    };

    if (loading) {
        return (
            <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                <div className="grid-3">
                    <div className="skeleton" style={{ height: 84 }} />
                    <div className="skeleton" style={{ height: 84 }} />
                    <div className="skeleton" style={{ height: 84 }} />
                </div>
                <div className="skeleton" style={{ height: 180 }} />
            </div>
        );
    }

    if (withdrawals.length === 0) {
        return (
            <div className="empty-state">
                <div className="empty-state-icon">
                    <ArrowDownLeft size={22} />
                </div>
                <div style={{ fontWeight: 600 }}>Nenhum resgate registrado</div>
                <p style={{ fontSize: "0.84rem" }}>
                    Quando você efetuar resgates (FIFO ou Menor Imposto), o detalhamento de principal, lucro, IOF e IR aparecerá aqui com opção de estorno.
                </p>
            </div>
        );
    }

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
            {/* KPIs do histórico de resgates */}
            <div className="grid-3">
                <div className="kpi-card">
                    <span className="kpi-label">Total Resgatado (Líq.)</span>
                    <span className="kpi-value text-success">{formatBRL(totals.net, { hide: hideValues })}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Lucro Bruto Realizado</span>
                    <span className="kpi-value text-info">{formatBRL(totals.grossYield, { hide: hideValues })}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Impostos Retidos (IOF + IR)</span>
                    <span className="kpi-value text-warning">{formatBRL(totals.taxes, { hide: hideValues })}</span>
                </div>
            </div>

            {bankOptions.length > 1 && (
                <div className="filter-pills">
                    <button
                        type="button"
                        onClick={() => setBankFilter("ALL")}
                        className={`filter-pill ${bankFilter === "ALL" ? "filter-pill-active" : ""}`}
                    >
                        Todas ({withdrawals.length})
                    </button>
                    {bankOptions.map((name) => (
                        <button
                            key={name}
                            type="button"
                            onClick={() => setBankFilter(name)}
                            className={`filter-pill ${bankFilter === name ? "filter-pill-active" : ""}`}
                        >
                            {name}
                        </button>
                    ))}
                </div>
            )}

            {/* Desktop Table */}
            <div className="table-container hide-mobile">
                <table className="data-table">
                    <thead>
                        <tr>
                            <th>Data Resgate</th>
                            <th>Instituição / Produto</th>
                            <th>Principal Retirado</th>
                            <th>Lucro Bruto</th>
                            <th>IOF</th>
                            <th>IR</th>
                            <th>Líquido Recebido</th>
                            <th style={{ textAlign: "right" }}>Ação</th>
                        </tr>
                    </thead>
                    <tbody>
                        {visible.map((w) => (
                            <tr key={w.id}>
                                <td className="mono text-secondary">{formatDateBR(w.withdrawal_date)}</td>
                                <td>
                                    <div style={{ fontWeight: 600 }}>{w.bank_name}</div>
                                    <div style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>
                                        {w.product_name}
                                        {w.deposit_date ? ` · Lote ${formatDateBR(w.deposit_date)}` : ""}
                                    </div>
                                </td>
                                <td className="mono">{formatBRL(Number(w.principal_withdrawn), { hide: hideValues })}</td>
                                <td className="mono text-info">{formatBRL(Number(w.gross_yield_realized), { hide: hideValues })}</td>
                                <td className="mono text-warning">{formatBRL(Number(w.iof_paid), { hide: hideValues })}</td>
                                <td className="mono text-warning">{formatBRL(Number(w.ir_paid), { hide: hideValues })}</td>
                                <td className="mono text-success" style={{ fontWeight: 800 }}>
                                    {formatBRL(Number(w.net_received), { hide: hideValues })}
                                </td>
                                <td style={{ textAlign: "right" }}>
                                    <button
                                        type="button"
                                        onClick={() => setUndoTarget(w)}
                                        className="btn btn-ghost btn-sm"
                                        title="Estornar este resgate e devolver principal ao lote"
                                    >
                                        <RotateCcw size={13} /> Estornar
                                    </button>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {/* Mobile Cards */}
            <div className="show-mobile-only" style={{ display: "flex", flexDirection: "column", gap: "0.65rem" }}>
                {visible.map((w) => (
                    <article key={w.id} className="card-subtle" style={{ borderLeft: `3px solid ${w.bank_color || "var(--accent)"}` }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.5rem" }}>
                            <div>
                                <div style={{ fontWeight: 700, fontSize: "0.92rem" }}>{w.bank_name} · {w.product_name}</div>
                                <div className="mono text-muted" style={{ fontSize: "0.75rem" }}>
                                    Resgate {formatDateBR(w.withdrawal_date)}
                                    {w.deposit_date ? ` · Lote ${formatDateBR(w.deposit_date)}` : ""}
                                </div>
                            </div>
                            <span className="mono text-success" style={{ fontWeight: 800 }}>
                                {formatBRL(Number(w.net_received), { hide: hideValues })}
                            </span>
                        </div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.65rem", marginTop: "0.55rem", fontSize: "0.76rem", color: "var(--text-secondary)" }}>
                            <span>Principal: <strong className="mono">{formatBRL(Number(w.principal_withdrawn), { hide: hideValues })}</strong></span>
                            <span>Lucro: <strong className="mono text-info">{formatBRL(Number(w.gross_yield_realized), { hide: hideValues })}</strong></span>
                            <span>IOF+IR: <strong className="mono text-warning">{formatBRL(Number(w.iof_paid) + Number(w.ir_paid), { hide: hideValues })}</strong></span>
                        </div>
                        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "0.5rem" }}>
                            <button type="button" onClick={() => setUndoTarget(w)} className="btn btn-ghost btn-sm">
                                <RotateCcw size={13} /> Estornar Resgate
                            </button>
                        </div>
                    </article>
                ))}
            </div>

            <ConfirmationModal
                isOpen={Boolean(undoTarget)}
                onClose={() => setUndoTarget(null)}
                title="Estornar Resgate"
                description={`Deseja estornar o resgate líquido de ${undoTarget ? formatBRL(Number(undoTarget.net_received)) : ""} (${undoTarget?.bank_name || ""})? O principal retirado será restaurado no lote original e o lote voltará a ficar ativo.`}
                confirmText="Confirmar Estorno"
                type="warning"
                onConfirm={handleReverseWithdrawal}
            />
        </div>
    );
}
