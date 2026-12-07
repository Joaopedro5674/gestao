"use client";

import React, { useState } from "react";
import { History, RefreshCw } from "lucide-react";
import { authFetch } from "@/lib/authFetch";
import { useToast } from "@/components/ToastProvider";
import { formatBRL } from "@/utils/formatters";
import { formatDateBR, getTodayBRT } from "@/utils/dateBrt";
import type { CapitalSummarySnapshot, DailySnapshotHistoryRow } from "./types";

interface TimeMachineTabProps {
    snapshots: DailySnapshotHistoryRow[];
    hideValues: boolean;
}

export default function TimeMachineTab({ snapshots, hideValues }: TimeMachineTabProps) {
    const { showToast } = useToast();
    const [replayDate, setReplayDate] = useState(getTodayBRT());
    const [loadingReplay, setLoadingReplay] = useState(false);
    const [replayData, setReplayData] = useState<CapitalSummarySnapshot | null>(null);

    const handleRunReplay = async () => {
        if (!replayDate) return;
        setLoadingReplay(true);
        try {
            const res = await authFetch(`/api/capital/summary?date=${encodeURIComponent(replayDate)}`);
            if (!res.ok) throw new Error("Falha ao recalcular patrimônio na data.");
            const data = (await res.json()) as CapitalSummarySnapshot;
            setReplayData(data);
        } catch {
            showToast("Erro ao consultar posição histórica.", "error");
        } finally {
            setLoadingReplay(false);
        }
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
            <div className="card">
                <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", marginBottom: "0.85rem" }}>
                    <History size={18} className="text-accent" />
                    <div>
                        <h3 style={{ fontSize: "1rem" }}>Máquina do Tempo (Replay Retroativo Exato)</h3>
                        <p style={{ fontSize: "0.8rem" }}>
                            Reconstrói aportes existentes e resgates ocorridos até a data selecionada usando a série histórica de CDI.
                        </p>
                    </div>
                </div>

                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.65rem", alignItems: "flex-end" }}>
                    <div className="form-group" style={{ marginBottom: 0, minWidth: 200 }}>
                        <label htmlFor="tm-date" className="label">Data de Referência</label>
                        <input
                            id="tm-date"
                            type="date"
                            value={replayDate}
                            onChange={(e) => setReplayDate(e.target.value)}
                            className="input mono"
                        />
                    </div>
                    <button
                        type="button"
                        onClick={() => void handleRunReplay()}
                        className="btn btn-primary"
                        disabled={loadingReplay}
                    >
                        <RefreshCw size={15} className={loadingReplay ? "spin-anim" : ""} />
                        {loadingReplay ? "Recalculando..." : "Recalcular Posição"}
                    </button>
                </div>

                {replayData && (
                    <div style={{ marginTop: "1.25rem", display: "flex", flexDirection: "column", gap: "1rem" }}>
                        <div className="grid-3">
                            <div className="kpi-card">
                                <span className="kpi-label">Líquido em {formatDateBR(replayData.reference_date)}</span>
                                <span className="kpi-value text-success">
                                    {formatBRL(replayData.total_net_balance, { hide: hideValues })}
                                </span>
                            </div>
                            <div className="kpi-card">
                                <span className="kpi-label">Bruto na Data</span>
                                <span className="kpi-value">
                                    {formatBRL(replayData.total_gross_balance, { hide: hideValues })}
                                </span>
                            </div>
                            <div className="kpi-card">
                                <span className="kpi-label">IOF + IR Provisionados</span>
                                <span className="kpi-value text-warning">
                                    {formatBRL(replayData.total_iof_provisioned + replayData.total_ir_provisioned, { hide: hideValues })}
                                </span>
                            </div>
                        </div>

                        {replayData.lots.length === 0 ? (
                            <p style={{ fontSize: "0.84rem", color: "var(--text-muted)" }}>
                                Não havia lotes ativos nesta data.
                            </p>
                        ) : (
                            <div className="table-container">
                                <table className="data-table">
                                    <thead>
                                        <tr>
                                            <th>Instituição</th>
                                            <th>Aporte</th>
                                            <th>Principal na Data</th>
                                            <th>Dias Úteis</th>
                                            <th>Saldo Líquido</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {replayData.lots.map((l) => (
                                            <tr key={l.lot_id}>
                                                <td>
                                                    <strong>{l.bank_name}</strong>{" "}
                                                    <span className="text-secondary">· {l.product_name}</span>
                                                </td>
                                                <td className="mono text-secondary">{formatDateBR(l.deposit_date)}</td>
                                                <td className="mono">{formatBRL(l.effective_principal, { hide: hideValues })}</td>
                                                <td className="mono">{l.business_days}</td>
                                                <td className="mono text-success" style={{ fontWeight: 700 }}>
                                                    {formatBRL(l.net_balance, { hide: hideValues })}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* Snapshots Diários */}
            <div className="card">
                <h3 style={{ fontSize: "1rem", marginBottom: "1rem" }}>Snapshots Diários Gravados ({snapshots.length})</h3>
                {snapshots.length === 0 ? (
                    <p style={{ fontSize: "0.84rem", color: "var(--text-muted)" }}>
                        Os snapshots são gravados automaticamente pelo cron diário.
                    </p>
                ) : (
                    <div className="table-container">
                        <table className="data-table">
                            <thead>
                                <tr>
                                    <th>Data</th>
                                    <th>Lotes</th>
                                    <th>CDI</th>
                                    <th>Rendimento Dia</th>
                                    <th>Saldo Bruto</th>
                                    <th>Saldo Líquido</th>
                                </tr>
                            </thead>
                            <tbody>
                                {snapshots.slice(0, 30).map((s) => (
                                    <tr key={s.date}>
                                        <td className="mono">{formatDateBR(s.date)}</td>
                                        <td className="mono text-secondary">{s.lot_count}</td>
                                        <td className="mono text-secondary">{s.cdi_used.toFixed(2).replace(".", ",")}%</td>
                                        <td className="mono text-success">
                                            {formatBRL(s.net_yield_day, { hide: hideValues, showSign: true })}
                                        </td>
                                        <td className="mono">{formatBRL(s.gross_balance, { hide: hideValues })}</td>
                                        <td className="mono" style={{ fontWeight: 700 }}>
                                            {formatBRL(s.net_balance, { hide: hideValues })}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}
