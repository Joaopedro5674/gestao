"use client";

import React, { useMemo, useState } from "react";
import { Trash2, ShieldCheck, Clock, Layers, ArrowDownLeft, ArrowUpDown, TrendingDown, CalendarClock, RefreshCw } from "lucide-react";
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
    onRequestWithdrawLot?: (lot: CapitalLotSummary) => void;
    onRequestRolloverLot?: (lot: CapitalLotSummary) => void;
}

type LotSort = "newest" | "oldest" | "largest" | "tax_drop" | "maturity";

export default function LotsTab({
    lots,
    banks,
    selectedBankId,
    onSelectBank,
    hideValues,
    onRequestDeleteLot,
    onRequestWithdrawLot,
    onRequestRolloverLot,
}: LotsTabProps) {
    const [sortBy, setSortBy] = useState<LotSort>("newest");

    const visibleLots = useMemo(() => {
        const list = selectedBankId === "ALL" ? lots : lots.filter((l) => l.bank_id === selectedBankId);
        return [...list].sort((a, b) => {
            if (sortBy === "oldest") return a.deposit_date.localeCompare(b.deposit_date);
            if (sortBy === "largest") return b.net_balance - a.net_balance;
            if (sortBy === "maturity") {
                const mA = a.days_until_maturity ?? 999999;
                const mB = b.days_until_maturity ?? 999999;
                return mA - mB;
            }
            if (sortBy === "tax_drop") {
                const dropA = a.days_until_iof_free > 0 ? a.days_until_iof_free : (a.days_until_next_ir_drop ?? 9999);
                const dropB = b.days_until_iof_free > 0 ? b.days_until_iof_free : (b.days_until_next_ir_drop ?? 9999);
                return dropA - dropB;
            }
            return b.deposit_date.localeCompare(a.deposit_date);
        });
    }, [lots, selectedBankId, sortBy]);

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "0.75rem" }}>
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

                {lots.length > 1 && (
                    <div style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                        <ArrowUpDown size={14} className="text-muted" />
                        <select
                            aria-label="Ordenar lotes"
                            value={sortBy}
                            onChange={(e) => setSortBy(e.target.value as LotSort)}
                            className="select"
                            style={{ width: "auto", padding: "0.4rem 0.65rem", fontSize: "0.8rem" }}
                        >
                            <option value="newest">Mais Recentes</option>
                            <option value="oldest">Mais Antigos (FIFO)</option>
                            <option value="largest">Maior Saldo</option>
                            <option value="tax_drop">Próx. Queda IOF/IR</option>
                            <option value="maturity">Próx. Vencimento RDB</option>
                        </select>
                    </div>
                )}
            </div>

            {visibleLots.length === 0 ? (
                <div className="empty-state">
                    <div className="empty-state-icon">
                        <Layers size={22} />
                    </div>
                    <div style={{ fontWeight: 600 }}>Nenhum lote ativo encontrado</div>
                    <p style={{ fontSize: "0.84rem" }}>
                        Registre um aporte usando o botão &ldquo;Aporte&rdquo; no topo para iniciar o cálculo diário de CDI.
                    </p>
                </div>
            ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                    {visibleLots.map((lot) => {
                        const isPartial = lot.effective_principal < lot.initial_principal - 0.01;
                        const roiPct =
                            lot.effective_principal > 0
                                ? (lot.total_net_yield / lot.effective_principal) * 100
                                : 0;
                        const iofProgressPct =
                            lot.tax_regime === "STANDARD" && !lot.iof_exempt
                                ? Math.min(100, Math.round((Math.min(30, lot.calendar_days) / 30) * 100))
                                : 100;

                        return (
                            <article
                                key={lot.lot_id}
                                className="card"
                                style={{
                                    borderLeft: `3px solid ${lot.bank_color || "var(--accent)"}`,
                                    display: "flex",
                                    flexDirection: "column",
                                    gap: "0.8rem",
                                }}
                            >
                                <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-start", gap: "0.75rem" }}>
                                    <div>
                                        <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                                            <span style={{ fontWeight: 700, fontSize: "0.98rem" }}>{lot.bank_name}</span>
                                            <span className="text-secondary" style={{ fontSize: "0.88rem" }}>
                                                {lot.product_name}
                                            </span>
                                            <span className="badge badge-accent mono">{lot.cdi_multiplier_pct}% CDI</span>

                                            {lot.tier_cap_limit != null && lot.tier_cap_limit > 0 && (
                                                <span className="badge badge-violet mono">
                                                    Teto {formatBRL(lot.tier_cap_limit, { hide: hideValues })} ({lot.excess_cdi_multiplier_pct ?? 100}% exc.)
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

                                            {lot.tax_regime !== "EXEMPT" &&
                                                lot.next_ir_rate_pct != null &&
                                                lot.days_until_next_ir_drop != null &&
                                                lot.days_until_next_ir_drop > 0 && (
                                                    <span
                                                        className={`badge mono ${
                                                            lot.days_until_next_ir_drop <= 15 ? "badge-info" : "badge-neutral"
                                                        }`}
                                                        title="Próxima queda na tabela regressiva de Imposto de Renda"
                                                    >
                                                        <TrendingDown size={11} /> IR {String(lot.ir_rate_pct).replace(".", ",")}% → {String(lot.next_ir_rate_pct).replace(".", ",")}% em {lot.days_until_next_ir_drop}d
                                                    </span>
                                                )}

                                            {lot.maturity_date && lot.days_until_maturity != null && (
                                                <span
                                                    className={`badge mono ${
                                                        lot.days_until_maturity <= 0
                                                            ? "badge-danger"
                                                            : lot.days_until_maturity <= 15
                                                                ? "badge-warning"
                                                                : "badge-neutral"
                                                    }`}
                                                    title={`Vencimento automático do título em ${formatDateBR(lot.maturity_date)}`}
                                                >
                                                    <CalendarClock size={11} />
                                                    {lot.days_until_maturity <= 0
                                                        ? `Venceu ${formatDateBR(lot.maturity_date)}`
                                                        : `Vence ${formatDateBR(lot.maturity_date)} (${lot.days_until_maturity}d)`}
                                                </span>
                                            )}
                                        </div>

                                        <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)", marginTop: "0.3rem" }}>
                                            Aporte em <span className="mono">{formatDateBR(lot.deposit_date)}</span> ·{" "}
                                            <span className="mono">{lot.calendar_days}</span> {lot.calendar_days === 1 ? "dia corrido" : "dias corridos"} ·{" "}
                                            <span className="mono">{lot.business_days}</span> {lot.business_days === 1 ? "dia útil" : "dias úteis"} · ROI líquido:{" "}
                                            <strong className="mono text-success">+{roiPct.toFixed(2).replace(".", ",")}%</strong>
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

                                    <div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
                                        <div style={{ textAlign: "right" }}>
                                            <div className="kpi-label" style={{ justifyContent: "flex-end" }}>Saldo Líquido</div>
                                            <div className="mono" style={{ fontSize: "1.2rem", fontWeight: 800 }}>
                                                {formatBRL(lot.net_balance, { hide: hideValues })}
                                            </div>
                                        </div>
                                        {onRequestRolloverLot &&
                                            lot.days_until_maturity != null &&
                                            lot.days_until_maturity <= 7 && (
                                                <button
                                                    type="button"
                                                    onClick={() => onRequestRolloverLot(lot)}
                                                    className="btn btn-primary btn-sm"
                                                    title="Registrar vencimento e reaplicação automática do valor líquido"
                                                >
                                                    <RefreshCw size={13} /> Reaplicar
                                                </button>
                                            )}
                                        {onRequestWithdrawLot && lot.net_balance > 0 && (
                                            <button
                                                type="button"
                                                onClick={() => onRequestWithdrawLot(lot)}
                                                className="btn btn-secondary btn-sm"
                                                title="Resgatar deste lote específico"
                                            >
                                                <ArrowDownLeft size={14} /> Resgatar
                                            </button>
                                        )}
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

                                {/* Barra de carência IOF (30 dias) quando aplicável */}
                                {lot.tax_regime === "STANDARD" && !lot.iof_exempt && (
                                    <div>
                                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.72rem", marginBottom: "0.25rem", color: "var(--text-secondary)" }}>
                                            <span>Carência IOF Regressivo (Dia {Math.min(30, lot.calendar_days)}/30)</span>
                                            <span className="mono text-warning">Faltam {lot.days_until_iof_free}d para IOF 0%</span>
                                        </div>
                                        <div className="progress-bar" style={{ height: 5 }}>
                                            <div
                                                className="progress-fill"
                                                style={{
                                                    width: `${iofProgressPct}%`,
                                                    background: "linear-gradient(90deg, var(--warning), var(--success))",
                                                }}
                                            />
                                        </div>
                                    </div>
                                )}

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
                                        <div className="kpi-label">IR ({String(lot.ir_rate_pct).replace(".", ",")}%)</div>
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
