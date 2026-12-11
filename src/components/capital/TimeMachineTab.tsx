"use client";

import React, { useMemo, useState } from "react";
import { History, RefreshCw, TrendingUp, Sparkles } from "lucide-react";
import { authFetch } from "@/lib/authFetch";
import { useToast } from "@/components/ToastProvider";
import { formatBRL, formatCurrencyInput, parseCurrencyInput, roundMoney } from "@/utils/formatters";
import { addDaysYmd, formatDateBR, getTodayBRT } from "@/utils/dateBrt";
import type { CapitalSummarySnapshot, DailySnapshotHistoryRow } from "./types";

interface TimeMachineTabProps {
    snapshots: DailySnapshotHistoryRow[];
    currentSummary?: CapitalSummarySnapshot | null;
    hideValues: boolean;
}

function getLastDayOfPreviousMonth(todayYmd: string): string {
    const [y, m] = todayYmd.split("-").map(Number);
    const d = new Date(y, m - 1, 0);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function TimeMachineTab({
    snapshots,
    currentSummary,
    hideValues,
}: TimeMachineTabProps) {
    const { showToast } = useToast();
    const todayStr = getTodayBRT();
    const [replayDate, setReplayDate] = useState(todayStr);
    const [loadingReplay, setLoadingReplay] = useState(false);
    const [replayData, setReplayData] = useState<CapitalSummarySnapshot | null>(null);

    // Projeção Futura
    const [monthlyContribRaw, setMonthlyContribRaw] = useState("0,00");

    const runReplayForDate = async (targetDate: string) => {
        if (!targetDate) return;
        const safeDate = targetDate > todayStr ? todayStr : targetDate;
        setReplayDate(safeDate);
        setLoadingReplay(true);
        try {
            const res = await authFetch(`/api/capital/summary?date=${encodeURIComponent(safeDate)}`);
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Falha ao recalcular patrimônio na data.");
            setReplayData(data as CapitalSummarySnapshot);
        } catch (err) {
            showToast(err instanceof Error ? err.message : "Erro ao consultar posição histórica.", "error");
        } finally {
            setLoadingReplay(false);
        }
    };

    // Dados ordenados cronologicamente para o gráfico SVG de evolução
    const chartData = useMemo(() => {
        const asc = [...snapshots]
            .sort((a, b) => a.date.localeCompare(b.date))
            .slice(-45);
        if (asc.length < 2) return null;

        const values = asc.map((s) => Number(s.net_balance || 0));
        const minVal = Math.min(...values);
        const maxVal = Math.max(...values);
        const range = Math.max(1, maxVal - minVal);
        const width = 680;
        const height = 160;
        const padX = 12;
        const padY = 14;

        const points = asc.map((s, idx) => {
            const x = padX + (idx / (asc.length - 1)) * (width - padX * 2);
            const y = height - padY - ((Number(s.net_balance || 0) - minVal) / range) * (height - padY * 2);
            return { x, y, row: s };
        });

        const linePath = points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
        const areaPath = `${linePath} L${points[points.length - 1].x.toFixed(1)},${height - padY} L${points[0].x.toFixed(1)},${height - padY} Z`;

        const first = asc[0];
        const last = asc[asc.length - 1];
        const delta = roundMoney(last.net_balance - first.net_balance);

        return { asc, points, linePath, areaPath, width, height, first, last, delta };
    }, [snapshots]);

    // Projeção composta (3, 6, 12, 24 meses) com CDI atual e % ponderado da carteira
    const projections = useMemo(() => {
        const baseBalance = currentSummary?.total_net_balance ?? 0;
        const cdiAnnual = currentSummary?.cdi_annual_rate ?? 14.15;
        const weightedPct = currentSummary?.weighted_cdi_pct ?? 100;
        const monthlyContrib = parseCurrencyInput(monthlyContribRaw);

        const annualGrossRate = (cdiAnnual / 100) * (weightedPct / 100);
        const monthlyGrossFactor = Math.pow(1 + annualGrossRate, 1 / 12) - 1;

        return [3, 6, 12, 24].map((months) => {
            // Alíquota média regressiva aproximada pelo horizonte
            const irRate = months <= 6 ? 0.225 : months <= 12 ? 0.2 : months <= 24 ? 0.175 : 0.15;
            const monthlyNetRate = monthlyGrossFactor * (1 - irRate);

            let balance = baseBalance;
            let totalInvested = baseBalance;
            for (let m = 0; m < months; m++) {
                balance = balance * (1 + monthlyNetRate) + monthlyContrib;
                totalInvested += monthlyContrib;
            }
            const projectedProfit = roundMoney(Math.max(0, balance - totalInvested));
            return {
                months,
                finalBalance: roundMoney(balance),
                projectedProfit,
                monthlyIncomeEnd: roundMoney(balance * monthlyNetRate),
                irPct: irRate * 100,
            };
        });
    }, [currentSummary, monthlyContribRaw]);

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
            {/* Replay Retroativo */}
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
                    <div className="form-group" style={{ marginBottom: 0, minWidth: 190 }}>
                        <label htmlFor="tm-date" className="label">Data de Referência</label>
                        <input
                            id="tm-date"
                            type="date"
                            max={todayStr}
                            value={replayDate}
                            onChange={(e) => setReplayDate(e.target.value)}
                            className="input mono"
                        />
                    </div>
                    <button
                        type="button"
                        onClick={() => void runReplayForDate(replayDate)}
                        className="btn btn-primary"
                        disabled={loadingReplay}
                    >
                        <RefreshCw size={15} className={loadingReplay ? "spin-anim" : ""} />
                        {loadingReplay ? "Recalculando..." : "Recalcular Posição"}
                    </button>

                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
                        {[
                            ["Ontem", addDaysYmd(todayStr, -1)],
                            ["7d atrás", addDaysYmd(todayStr, -7)],
                            ["30d atrás", addDaysYmd(todayStr, -30)],
                            ["Fim mês ant.", getLastDayOfPreviousMonth(todayStr)],
                        ].map(([label, dt]) => (
                            <button
                                key={label}
                                type="button"
                                disabled={loadingReplay}
                                onClick={() => void runReplayForDate(dt)}
                                className="btn btn-secondary btn-sm"
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                </div>

                {replayData && (
                    <div style={{ marginTop: "1.25rem", display: "flex", flexDirection: "column", gap: "1rem" }}>
                        <div className="grid-kpi">
                            <div className="kpi-card">
                                <span className="kpi-label">Líquido em {formatDateBR(replayData.reference_date)}</span>
                                <span className="kpi-value text-success">
                                    {formatBRL(replayData.total_net_balance, { hide: hideValues })}
                                </span>
                                <span style={{ fontSize: "0.73rem", color: "var(--text-secondary)" }}>
                                    CDI na data: <strong className="mono">{replayData.cdi_annual_rate.toFixed(2).replace(".", ",")}% a.a.</strong>
                                </span>
                            </div>
                            <div className="kpi-card">
                                <span className="kpi-label">Principal Ativo</span>
                                <span className="kpi-value">
                                    {formatBRL(replayData.total_principal, { hide: hideValues })}
                                </span>
                                <span style={{ fontSize: "0.73rem", color: "var(--text-secondary)" }}>
                                    Bruto: <strong className="mono">{formatBRL(replayData.total_gross_balance, { hide: hideValues })}</strong>
                                </span>
                            </div>
                            <div className="kpi-card">
                                <span className="kpi-label">Rendimento no Mês (Líq.)</span>
                                <span className="kpi-value text-info">
                                    {formatBRL(replayData.total_monthly_yield_net ?? 0, { hide: hideValues, showSign: true })}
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

            {/* Simulador de Projeção Futura */}
            {currentSummary && (
                <div className="card">
                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", marginBottom: "1rem" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
                            <Sparkles size={18} className="text-accent" />
                            <div>
                                <h3 style={{ fontSize: "1rem" }}>Projeção Composta (CDI Atual)</h3>
                                <p style={{ fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                                    Baseado no saldo líquido atual ({formatBRL(currentSummary.total_net_balance, { hide: hideValues })}), CDI{" "}
                                    <span className="mono">{currentSummary.cdi_annual_rate.toFixed(2).replace(".", ",")}%</span> e carteira média de{" "}
                                    <span className="mono">{(currentSummary.weighted_cdi_pct ?? 100).toFixed(1).replace(".", ",")}% CDI</span>.
                                </p>
                            </div>
                        </div>

                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                            <label htmlFor="proj-contrib" style={{ fontSize: "0.78rem", color: "var(--text-secondary)", whiteSpace: "nowrap" }}>
                                Aporte mensal (R$):
                            </label>
                            <input
                                id="proj-contrib"
                                type="text"
                                inputMode="decimal"
                                value={monthlyContribRaw}
                                onChange={(e) => setMonthlyContribRaw(formatCurrencyInput(e.target.value))}
                                className="input mono"
                                style={{ width: 130, padding: "0.38rem 0.6rem", fontSize: "0.84rem" }}
                            />
                        </div>
                    </div>

                    <div className="grid-kpi">
                        {projections.map((p) => (
                            <div key={p.months} className="card-subtle">
                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                                    <span className="kpi-label">Em {p.months} meses</span>
                                    <span className="badge badge-neutral mono">IR {String(p.irPct).replace(".", ",")}%</span>
                                </div>
                                <div className="mono" style={{ fontSize: "1.18rem", fontWeight: 800, marginTop: "0.3rem" }}>
                                    {formatBRL(p.finalBalance, { hide: hideValues })}
                                </div>
                                <div style={{ fontSize: "0.75rem", color: "var(--success)", marginTop: "0.2rem" }}>
                                    Juros líq.: <strong className="mono">{formatBRL(p.projectedProfit, { hide: hideValues, showSign: true })}</strong>
                                </div>
                                <div style={{ fontSize: "0.73rem", color: "var(--text-muted)", marginTop: "0.1rem" }}>
                                    Renda passiva/mês: <span className="mono text-secondary">{formatBRL(p.monthlyIncomeEnd, { hide: hideValues })}</span>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Gráfico SVG de Evolução Patrimonial */}
            {chartData && (
                <div className="card">
                    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", marginBottom: "0.85rem" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                            <TrendingUp size={17} className="text-success" />
                            <h3 style={{ fontSize: "1rem" }}>Evolução Patrimonial (Últimos {chartData.asc.length} registros)</h3>
                        </div>
                        <span className={`badge mono ${chartData.delta >= 0 ? "badge-success" : "badge-danger"}`}>
                            {formatBRL(chartData.delta, { hide: hideValues, showSign: true })} no período
                        </span>
                    </div>

                    <div style={{ width: "100%", overflow: "hidden" }}>
                        <svg
                            viewBox={`0 0 ${chartData.width} ${chartData.height}`}
                            style={{ width: "100%", height: "auto", display: "block" }}
                            role="img"
                            aria-label="Gráfico de evolução patrimonial em renda fixa"
                        >
                            <defs>
                                <linearGradient id="capitalAreaGrad" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0%" stopColor="var(--success)" stopOpacity="0.32" />
                                    <stop offset="100%" stopColor="var(--success)" stopOpacity="0.02" />
                                </linearGradient>
                            </defs>
                            <path d={chartData.areaPath} fill="url(#capitalAreaGrad)" />
                            <path d={chartData.linePath} fill="none" stroke="var(--success)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
                            {chartData.points.map((p, idx) =>
                                idx === 0 || idx === chartData.points.length - 1 ? (
                                    <circle
                                        key={p.row.date}
                                        cx={p.x}
                                        cy={p.y}
                                        r="4"
                                        fill="var(--bg-surface)"
                                        stroke="var(--success)"
                                        strokeWidth="2.5"
                                    />
                                ) : null
                            )}
                        </svg>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.75rem", color: "var(--text-muted)", marginTop: "0.35rem" }}>
                        <span className="mono">
                            {formatDateBR(chartData.first.date)} · {formatBRL(chartData.first.net_balance, { hide: hideValues })}
                        </span>
                        <span className="mono text-primary" style={{ fontWeight: 700 }}>
                            {formatDateBR(chartData.last.date)} · {formatBRL(chartData.last.net_balance, { hide: hideValues })}
                        </span>
                    </div>
                </div>
            )}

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
