"use client";

import React from "react";
import { Trash2, ShieldCheck, Clock, Layers } from "lucide-react";
import { formatBRL } from "@/utils/formatters";
import { formatDateBR } from "@/utils/dateBrt";
import type { CapitalBankSummary, CapitalLotSummary } from "./types";

interface LotsTabProps {
    lots: CapitalLotSummary[];
    banks: CapitalBankSummary[];
    selectedBankId: string;
    onSelectBank: (id: string) => void;
    hideValues: boolean;
    onRequestDeleteLot: (lot: CapitalLotSummary) => void;
}

export default function LotsTab({
    lots,
    banks,
    selectedBankId,
    onSelectBank,
    hideValues,
    onRequestDeleteLot,
}: LotsTabProps) {
    const visibleLots =
        selectedBankId === "ALL"
            ? lots
            : lots.filter((l) => l.bank_id === selectedBankId);

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
            <div className="filter-pills">
                <button
                    type="button"
                    onClick={() => onSelectBank("ALL")}
                    className={`filter-pill ${selectedBankId === "ALL" ? "filter-pill-active" : ""}`}
                >
                    Todas Instituições ({lots.length})
                </button>
                {banks
                    .filter((b) => b.lot_count > 0)
                    .map((b) => (
                        <button
                            key={b.id}
                            type="button"
                            onClick={() => onSelectBank(b.id)}
                            className={`filter-pill ${selectedBankId === b.id ? "filter-pill-active" : ""}`}
                        >
                            {b.name} ({b.lot_count})
                        </button>
                    ))}
            </div>

            {visibleLots.length === 0 ? (
                <div className="empty-state">
                    <div className="empty-state-icon">
                        <Layers size={22} />
                    </div>
                    <div style={{ fontWeight: 600 }}>Nenhum lote ativo encontrado</div>
                    <p style={{ fontSize: "0.84rem" }}>
                        Registre um aporte usando o botão &ldquo;+ Aporte&rdquo; no topo para iniciar o cálculo diário de CDI.
                    </p>
                </div>
            ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                    {visibleLots.map((lot) => {
                        const isPartial = lot.effective_principal < lot.initial_principal - 0.01;
                        return (
                            <article
                                key={lot.lot_id}
                                className="card"
                                style={{
                                    borderLeft: `3px solid ${lot.bank_color || "var(--accent)"}`,
                                    display: "flex",
                                    flexDirection: "column",
                                    gap: "0.85rem",
                                }}
                            >
                                <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-start", gap: "0.75rem" }}>
                                    <div>
                                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                                            <span style={{ fontWeight: 700, fontSize: "0.98rem" }}>{lot.bank_name}</span>
                                            <span className="text-secondary" style={{ fontSize: "0.88rem" }}>
                                                {lot.product_name}
                                            </span>
                                            <span className="badge badge-accent mono">{lot.cdi_multiplier_pct}% CDI</span>

                                            {lot.tier_cap_limit && (
                                                <span className="badge badge-violet mono">
                                                    Teto {formatBRL(lot.tier_cap_limit)} ({lot.excess_cdi_multiplier_pct || 100}% exc.)
                                                </span>
                                            )}

                                            {lot.tax_regime === "EXEMPT" ? (
                                                <span className="badge badge-success">
                                                    <ShieldCheck size={12} /> Isento IOF & IR
                                                </span>
                                            ) : lot.iof_exempt ? (
                                                <span className="badge badge-success">
                                                    <ShieldCheck size={12} /> IOF 0%
                                                </span>
                                            ) : (
                                                <span className="badge badge-warning mono">
                                                    <Clock size={12} /> IOF {lot.iof_rate_pct}% (zera em {lot.days_until_iof_free}d)
                                                </span>
                                            )}
                                        </div>

                                        <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)", marginTop: "0.3rem" }}>
                                            Aporte em <span className="mono">{formatDateBR(lot.deposit_date)}</span> ·{" "}
                                            <span className="mono">{lot.calendar_days}</span> dias corridos ·{" "}
                                            <span className="mono">{lot.business_days}</span> dias úteis
                                            {isPartial && (
                                                <span className="badge badge-info" style={{ marginLeft: "0.45rem" }}>
                                                    Resgate Parcial
                                                </span>
                                            )}
                                        </div>
                                        {lot.notes && (
                                            <div style={{ fontSize: "0.76rem", color: "var(--text-muted)", marginTop: "0.2rem" }}>
                                                {lot.notes}
                                            </div>
                                        )}
                                    </div>

                                    <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
                                        <div style={{ textAlign: "right" }}>
                                            <div className="kpi-label" style={{ justifyContent: "flex-end" }}>Saldo Líquido</div>
                                            <div className="mono" style={{ fontSize: "1.2rem", fontWeight: 800 }}>
                                                {formatBRL(lot.net_balance, { hide: hideValues })}
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => onRequestDeleteLot(lot)}
                                            className="btn btn-ghost btn-sm"
                                            aria-label="Excluir lote"
                                            style={{ color: "var(--danger)", padding: "0.4rem" }}
                                        >
                                            <Trash2 size={15} />
                                        </button>
                                    </div>
                                </div>

                                <div
                                    className="card-subtle"
                                    style={{
                                        display: "grid",
                                        gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))",
                                        gap: "0.65rem",
                                        padding: "0.7rem 0.85rem",
                                    }}
                                >
                                    <div>
                                        <div className="kpi-label">Principal Ativo</div>
                                        <div className="mono" style={{ fontWeight: 700, fontSize: "0.88rem" }}>
                                            {formatBRL(lot.effective_principal, { hide: hideValues })}
                                        </div>
                                    </div>
                                    <div>
                                        <div className="kpi-label">Lucro Líquido</div>
                                        <div className="mono text-success" style={{ fontWeight: 700, fontSize: "0.88rem" }}>
                                            {formatBRL(lot.total_net_yield, { hide: hideValues, showSign: true })}
                                        </div>
                                    </div>
                                    <div>
                                        <div className="kpi-label">Hoje (Líq.)</div>
                                        <div className="mono text-info" style={{ fontWeight: 700, fontSize: "0.88rem" }}>
                                            {formatBRL(lot.daily_yield_net, { hide: hideValues, showSign: true })}
                                        </div>
                                    </div>
                                    <div>
                                        <div className="kpi-label">IOF ({lot.iof_rate_pct}%)</div>
                                        <div className="mono text-warning" style={{ fontWeight: 600, fontSize: "0.88rem" }}>
                                            {formatBRL(lot.iof_amount, { hide: hideValues })}
                                        </div>
                                    </div>
                                    <div>
                                        <div className="kpi-label">IR ({lot.ir_rate_pct}%)</div>
                                        <div className="mono text-warning" style={{ fontWeight: 600, fontSize: "0.88rem" }}>
                                            {formatBRL(lot.ir_amount, { hide: hideValues })}
                                        </div>
                                    </div>
                                </div>
                            </article>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
