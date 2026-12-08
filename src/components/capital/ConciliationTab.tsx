"use client";

import React, { useState } from "react";
import { Scale, CheckCircle2, AlertTriangle, Trash2, RefreshCw } from "lucide-react";
import { authFetch } from "@/lib/authFetch";
import { useToast } from "@/components/ToastProvider";
import ConfirmationModal from "@/components/ConfirmationModal";
import { formatBRL, formatCurrencyInput, parseCurrencyInput, roundMoney } from "@/utils/formatters";
import { formatDateBR } from "@/utils/dateBrt";
import type { CapitalBankSummary, ConciliationHistoryItem } from "./types";

interface ConciliationTabProps {
    banks: CapitalBankSummary[];
    history: ConciliationHistoryItem[];
    selectedBankId: string;
    onSelectBank: (id: string) => void;
    hideValues: boolean;
    onSuccessRefresh: () => Promise<void>;
}

export default function ConciliationTab({
    banks,
    history,
    selectedBankId,
    onSelectBank,
    hideValues,
    onSuccessRefresh,
}: ConciliationTabProps) {
    const { showToast } = useToast();
    const [reportedRaw, setReportedRaw] = useState("");
    const [auditing, setAuditing] = useState(false);
    const [clearOpen, setClearOpen] = useState(false);
    const [lastAudit, setLastAudit] = useState<{
        userReported: number;
        calculated: number;
        divergenceCents: number;
        status: "MATCH" | "DIVERGENT" | "ADJUSTED";
        message: string;
    } | null>(null);

    const activeBank = banks.find((b) => b.id === selectedBankId) || banks[0];
    const typedValue = reportedRaw.trim() ? parseCurrencyInput(reportedRaw) : null;
    const liveDiff =
        activeBank && typedValue !== null ? roundMoney(typedValue - activeBank.net_balance) : null;

    const runAudit = async (autoAdjust: boolean) => {
        if (!activeBank) {
            showToast("Cadastre uma instituição primeiro.", "error");
            return;
        }
        const reportedVal = parseCurrencyInput(reportedRaw);
        if (!reportedRaw.trim() || reportedVal < 0) {
            showToast("Informe o saldo real exibido no app do banco.", "error");
            return;
        }

        setAuditing(true);
        try {
            const res = await authFetch("/api/capital/conciliate", {
                method: "POST",
                body: JSON.stringify({
                    bank_id: activeBank.id,
                    user_reported_balance: reportedVal,
                    auto_adjust: autoAdjust,
                }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Erro ao conciliar");

            setLastAudit(data.audit);
            if (autoAdjust && data.audit.status === "ADJUSTED") {
                showToast("Ajuste de conciliação aplicado!", "success");
            } else if (data.audit.status === "MATCH") {
                showToast("Saldo 100% compatível com o motor!", "success");
            } else {
                showToast(data.audit.message || "Divergência detectada na auditoria.", "warning");
            }
            await onSuccessRefresh();
        } catch (err) {
            showToast(err instanceof Error ? err.message : "Erro ao auditar.", "error");
        } finally {
            setAuditing(false);
        }
    };

    const handleClearHistory = async () => {
        const res = await authFetch("/api/capital/conciliate", { method: "DELETE" });
        if (!res.ok) {
            showToast("Erro ao limpar histórico.", "error");
            return;
        }
        showToast("Histórico de conciliações limpo.", "info");
        setClearOpen(false);
        await onSuccessRefresh();
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
            <div className="card">
                <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", marginBottom: "1rem" }}>
                    <Scale size={18} className="text-accent" />
                    <h3 style={{ fontSize: "1rem" }}>Auditar Divergência (Motor vs App do Banco)</h3>
                </div>

                <div className="grid-2" style={{ marginBottom: "0.85rem" }}>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                        <label htmlFor="conc-bank" className="label">Instituição</label>
                        <select
                            id="conc-bank"
                            value={activeBank?.id || ""}
                            onChange={(e) => {
                                onSelectBank(e.target.value);
                                setLastAudit(null);
                            }}
                            className="select"
                        >
                            {banks.map((b) => (
                                <option key={b.id} value={b.id}>
                                    {b.name} — Motor: {formatBRL(b.net_balance, { hide: hideValues })}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="form-group" style={{ marginBottom: 0 }}>
                        <label htmlFor="conc-val" className="label">Saldo Líquido no App do Banco (R$)</label>
                        <input
                            id="conc-val"
                            type="text"
                            inputMode="decimal"
                            placeholder="0,00"
                            value={reportedRaw}
                            onChange={(e) => setReportedRaw(formatCurrencyInput(e.target.value))}
                            className="input mono"
                        />
                        {liveDiff !== null && (
                            <div style={{ fontSize: "0.74rem", marginTop: "0.25rem", color: Math.abs(liveDiff) <= 0.05 ? "var(--success)" : "var(--warning)" }}>
                                Diferença estimada:{" "}
                                <strong className="mono">
                                    {formatBRL(liveDiff, { hide: hideValues, showSign: true })}
                                </strong>
                            </div>
                        )}
                    </div>
                </div>

                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.65rem" }}>
                    <button
                        type="button"
                        onClick={() => void runAudit(false)}
                        className="btn btn-primary"
                        disabled={auditing || !activeBank}
                    >
                        <RefreshCw size={15} className={auditing ? "spin-anim" : ""} />
                        {auditing ? "Auditando..." : "Auditar Divergência"}
                    </button>

                    {lastAudit && lastAudit.status === "DIVERGENT" && (
                        <button
                            type="button"
                            onClick={() => void runAudit(true)}
                            className="btn btn-success"
                            disabled={auditing}
                        >
                            <CheckCircle2 size={15} />
                            Registrar Ajuste Automático
                        </button>
                    )}
                </div>

                {lastAudit && (
                    <div
                        className="card-subtle"
                        style={{
                            marginTop: "1rem",
                            borderColor:
                                lastAudit.status === "DIVERGENT"
                                    ? "var(--warning-border)"
                                    : "var(--success-border)",
                            background:
                                lastAudit.status === "DIVERGENT"
                                    ? "var(--warning-soft)"
                                    : "var(--success-soft)",
                        }}
                    >
                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontWeight: 700, fontSize: "0.92rem" }}>
                            {lastAudit.status === "DIVERGENT" ? (
                                <AlertTriangle size={17} className="text-warning" />
                            ) : (
                                <CheckCircle2 size={17} className="text-success" />
                            )}
                            <span>{lastAudit.message}</span>
                        </div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "1.2rem", marginTop: "0.6rem", fontSize: "0.82rem" }}>
                            <span>App do Banco: <strong className="mono">{formatBRL(lastAudit.userReported, { hide: hideValues })}</strong></span>
                            <span>Motor Core: <strong className="mono">{formatBRL(lastAudit.calculated, { hide: hideValues })}</strong></span>
                            <span>Diferença: <strong className="mono">{formatBRL(lastAudit.divergenceCents, { hide: hideValues, showSign: true })}</strong></span>
                        </div>
                    </div>
                )}
            </div>

            {/* Histórico de Conciliações */}
            <div className="card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem" }}>
                    <h3 style={{ fontSize: "1rem" }}>Histórico de Auditorias ({history.length})</h3>
                    {history.length > 0 && (
                        <button
                            type="button"
                            onClick={() => setClearOpen(true)}
                            className="btn btn-ghost btn-sm"
                            style={{ color: "var(--danger)" }}
                        >
                            <Trash2 size={14} /> Limpar Histórico
                        </button>
                    )}
                </div>

                {history.length === 0 ? (
                    <p style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}>
                        Nenhuma conciliação registrada ainda.
                    </p>
                ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.55rem" }}>
                        {history.map((item) => (
                            <div
                                key={item.id}
                                className="card-subtle"
                                style={{
                                    display: "flex",
                                    flexWrap: "wrap",
                                    alignItems: "center",
                                    justifyContent: "space-between",
                                    gap: "0.75rem",
                                }}
                            >
                                <div>
                                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                                        <strong>{item.bank_name}</strong>
                                        <span
                                            className={`badge ${
                                                item.status === "MATCH"
                                                    ? "badge-success"
                                                    : item.status === "ADJUSTED"
                                                        ? "badge-info"
                                                        : "badge-warning"
                                            }`}
                                        >
                                            {item.status}
                                        </span>
                                        <span className="mono text-muted" style={{ fontSize: "0.74rem" }}>
                                            {formatDateBR(item.check_date)}
                                        </span>
                                    </div>
                                    {item.adjustment_notes && (
                                        <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)", marginTop: "0.2rem" }}>
                                            {item.adjustment_notes}
                                        </div>
                                    )}
                                </div>
                                <div className="mono" style={{ fontSize: "0.84rem", textAlign: "right" }}>
                                    <div>App: {formatBRL(Number(item.user_reported_balance), { hide: hideValues })}</div>
                                    <div className="text-muted">Motor: {formatBRL(Number(item.engine_calculated_balance), { hide: hideValues })}</div>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            <ConfirmationModal
                isOpen={clearOpen}
                onClose={() => setClearOpen(false)}
                title="Limpar Histórico de Conciliações"
                description="Deseja apagar todas as auditorias de conciliação registradas? Os lotes e ajustes já aplicados não serão revertidos."
                confirmText="Limpar Histórico"
                type="danger"
                onConfirm={handleClearHistory}
            />
        </div>
    );
}
