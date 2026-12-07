"use client";

import React, { useEffect, useState } from "react";
import { Plus, ArrowDownLeft, Save, Calculator } from "lucide-react";
import Modal from "@/components/ui/Modal";
import { authFetch } from "@/lib/authFetch";
import { useToast } from "@/components/ToastProvider";
import { formatBRL, formatCurrencyInput, parseCurrencyInput } from "@/utils/formatters";
import { formatDateBR, getTodayBRT } from "@/utils/dateBrt";
import type { CapitalBankItem, CapitalBankSummary, CapitalRuleItem } from "./types";

/* ======================== MODAL NOVO APORTE ======================== */

interface AporteModalProps {
    isOpen: boolean;
    onClose: () => void;
    rules: CapitalRuleItem[];
    onSuccess: () => Promise<void>;
}

export function AporteModal({ isOpen, onClose, rules, onSuccess }: AporteModalProps) {
    const { showToast } = useToast();
    const [ruleId, setRuleId] = useState("");
    const [valorRaw, setValorRaw] = useState("");
    const [depositDate, setDepositDate] = useState(getTodayBRT());
    const [notes, setNotes] = useState("");
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        if (isOpen) {
            setRuleId(rules[0]?.id || "");
            setValorRaw("");
            setDepositDate(getTodayBRT());
            setNotes("");
        }
    }, [isOpen, rules]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const principal = parseCurrencyInput(valorRaw);
        if (!ruleId || principal <= 0) {
            showToast("Selecione o produto e informe um valor válido.", "error");
            return;
        }
        setSubmitting(true);
        try {
            const res = await authFetch("/api/capital/lots", {
                method: "POST",
                body: JSON.stringify({
                    product_rule_version_id: ruleId,
                    initial_principal: principal,
                    deposit_date: depositDate,
                    notes: notes.trim() || null,
                }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Erro ao registrar aporte");
            showToast("Aporte registrado com sucesso!", "success");
            await onSuccess();
            onClose();
        } catch (err) {
            showToast(err instanceof Error ? err.message : "Erro ao registrar aporte.", "error");
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title="Registrar Novo Aporte"
            subtitle="O motor calculará rendimento diário B3/CDI, IOF e IR automaticamente por lote."
            size="sm"
            disableBackdropClose={submitting}
            footer={
                <>
                    <button type="button" onClick={onClose} className="btn btn-secondary" disabled={submitting}>
                        Cancelar
                    </button>
                    <button type="submit" form="capital-aporte-form" className="btn btn-primary" disabled={submitting || rules.length === 0}>
                        <Plus size={15} /> {submitting ? "Registrando..." : "Confirmar Aporte"}
                    </button>
                </>
            }
        >
            <form id="capital-aporte-form" onSubmit={handleSubmit}>
                <div className="form-group">
                    <label htmlFor="aporte-rule" className="label">Instituição / Produto *</label>
                    <select
                        id="aporte-rule"
                        value={ruleId}
                        onChange={(e) => setRuleId(e.target.value)}
                        className="select"
                        required
                    >
                        {rules.length === 0 ? (
                            <option value="">Cadastre um produto na aba Regras primeiro</option>
                        ) : (
                            rules.map((r) => (
                                <option key={r.id} value={r.id}>
                                    {r.bank?.name || "Banco"} — {r.product?.name || "Produto"} ({r.indexer_percentage}% CDI)
                                </option>
                            ))
                        )}
                    </select>
                </div>

                <div className="grid-2" style={{ gap: "0.75rem" }}>
                    <div className="form-group">
                        <label htmlFor="aporte-val" className="label">Valor do Aporte (R$) *</label>
                        <input
                            id="aporte-val"
                            type="text"
                            inputMode="decimal"
                            required
                            placeholder="1.000,00"
                            value={valorRaw}
                            onChange={(e) => setValorRaw(formatCurrencyInput(e.target.value))}
                            className="input mono"
                        />
                    </div>
                    <div className="form-group">
                        <label htmlFor="aporte-date" className="label">Data do Aporte *</label>
                        <input
                            id="aporte-date"
                            type="date"
                            required
                            value={depositDate}
                            onChange={(e) => setDepositDate(e.target.value)}
                            className="input mono"
                        />
                    </div>
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                    <label htmlFor="aporte-notes" className="label">Observações (Opcional)</label>
                    <input
                        id="aporte-notes"
                        type="text"
                        placeholder="Ex: Reserva de emergência, lucro aluguéis..."
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        className="input"
                    />
                </div>
            </form>
        </Modal>
    );
}

/* ======================== MODAL RESGATE COM PREVIEW FIFO ======================== */

interface ResgatePreview {
    totals: {
        amount_requested: number;
        total_principal_withdrawn: number;
        total_gross_yield: number;
        total_iof_paid: number;
        total_ir_paid: number;
        total_net_received: number;
        lots_affected: number;
    };
    breakdown: Array<{
        lot_id: string;
        product_name: string;
        deposit_date: string;
        iof_paid: number;
        ir_paid: number;
        net_received: number;
    }>;
}

interface ResgateModalProps {
    isOpen: boolean;
    onClose: () => void;
    banks: CapitalBankSummary[];
    onSuccess: () => Promise<void>;
}

export function ResgateModal({ isOpen, onClose, banks, onSuccess }: ResgateModalProps) {
    const { showToast } = useToast();
    const activeBanks = banks.filter((b) => b.net_balance > 0);
    const [bankId, setBankId] = useState("");
    const [valorRaw, setValorRaw] = useState("");
    const [withdrawalDate, setWithdrawalDate] = useState(getTodayBRT());
    const [preview, setPreview] = useState<ResgatePreview | null>(null);
    const [loadingPreview, setLoadingPreview] = useState(false);
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        if (isOpen) {
            setBankId(activeBanks[0]?.id || "");
            setValorRaw("");
            setWithdrawalDate(getTodayBRT());
            setPreview(null);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen]);

    const handleSimulate = async () => {
        const amount = parseCurrencyInput(valorRaw);
        if (!bankId || amount <= 0) {
            showToast("Selecione o banco e informe um valor válido.", "error");
            return;
        }
        setLoadingPreview(true);
        try {
            const res = await authFetch("/api/capital/withdrawals", {
                method: "POST",
                body: JSON.stringify({
                    bank_id: bankId,
                    amount,
                    withdrawal_date: withdrawalDate,
                    preview: true,
                }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Não foi possível simular");
            setPreview(data);
        } catch (err) {
            setPreview(null);
            showToast(err instanceof Error ? err.message : "Erro na simulação.", "error");
        } finally {
            setLoadingPreview(false);
        }
    };

    const handleConfirm = async (e: React.FormEvent) => {
        e.preventDefault();
        const amount = parseCurrencyInput(valorRaw);
        if (!bankId || amount <= 0) {
            showToast("Informe o valor do resgate.", "error");
            return;
        }
        setSubmitting(true);
        try {
            const res = await authFetch("/api/capital/withdrawals", {
                method: "POST",
                body: JSON.stringify({
                    bank_id: bankId,
                    amount,
                    withdrawal_date: withdrawalDate,
                    preview: false,
                }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Falha ao efetuar resgate");
            showToast("Resgate FIFO efetivado e saldo atualizado!", "success");
            await onSuccess();
            onClose();
        } catch (err) {
            showToast(err instanceof Error ? err.message : "Erro ao resgatar.", "error");
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title="Efetuar Resgate (FIFO)"
            subtitle="Resgata automaticamente os lotes mais antigos primeiro para minimizar IOF e IR."
            size="md"
            disableBackdropClose={submitting}
            footer={
                <>
                    <button type="button" onClick={onClose} className="btn btn-secondary" disabled={submitting}>
                        Cancelar
                    </button>
                    <button type="button" onClick={() => void handleSimulate()} className="btn btn-secondary" disabled={loadingPreview || submitting || activeBanks.length === 0}>
                        <Calculator size={15} /> {loadingPreview ? "Simulando..." : "Simular Impostos"}
                    </button>
                    <button type="submit" form="capital-resgate-form" className="btn btn-danger" disabled={submitting || activeBanks.length === 0}>
                        <ArrowDownLeft size={15} /> {submitting ? "Processando..." : "Confirmar Resgate"}
                    </button>
                </>
            }
        >
            <form id="capital-resgate-form" onSubmit={handleConfirm}>
                <div className="form-group">
                    <label htmlFor="resg-bank" className="label">Instituição de Origem *</label>
                    <select
                        id="resg-bank"
                        value={bankId}
                        onChange={(e) => {
                            setBankId(e.target.value);
                            setPreview(null);
                        }}
                        className="select"
                        required
                    >
                        {activeBanks.length === 0 ? (
                            <option value="">Sem saldo disponível para resgate</option>
                        ) : (
                            activeBanks.map((b) => (
                                <option key={b.id} value={b.id}>
                                    {b.name} — Disponível: {formatBRL(b.net_balance)}
                                </option>
                            ))
                        )}
                    </select>
                </div>

                <div className="grid-2" style={{ gap: "0.75rem" }}>
                    <div className="form-group">
                        <label htmlFor="resg-val" className="label">Valor Líquido a Resgatar (R$) *</label>
                        <input
                            id="resg-val"
                            type="text"
                            inputMode="decimal"
                            required
                            placeholder="500,00"
                            value={valorRaw}
                            onChange={(e) => {
                                setValorRaw(formatCurrencyInput(e.target.value));
                                setPreview(null);
                            }}
                            className="input mono"
                        />
                    </div>
                    <div className="form-group">
                        <label htmlFor="resg-date" className="label">Data do Resgate *</label>
                        <input
                            id="resg-date"
                            type="date"
                            required
                            value={withdrawalDate}
                            onChange={(e) => {
                                setWithdrawalDate(e.target.value);
                                setPreview(null);
                            }}
                            className="input mono"
                        />
                    </div>
                </div>

                {preview && (
                    <div
                        className="card-subtle"
                        style={{
                            borderColor: "var(--info-border)",
                            background: "var(--info-soft)",
                            display: "flex",
                            flexDirection: "column",
                            gap: "0.6rem",
                        }}
                    >
                        <div style={{ fontWeight: 700, fontSize: "0.86rem", color: "var(--info)" }}>
                            Simulação FIFO ({preview.totals.lots_affected} lote(s) afetado(s))
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: "0.4rem", fontSize: "0.8rem" }}>
                            <span>Principal: <strong className="mono">{formatBRL(preview.totals.total_principal_withdrawn)}</strong></span>
                            <span>Lucro Bruto: <strong className="mono text-success">{formatBRL(preview.totals.total_gross_yield)}</strong></span>
                            <span>IOF Retido: <strong className="mono text-warning">{formatBRL(preview.totals.total_iof_paid)}</strong></span>
                            <span>IR Retido: <strong className="mono text-warning">{formatBRL(preview.totals.total_ir_paid)}</strong></span>
                        </div>
                        <div style={{ fontSize: "0.76rem", color: "var(--text-secondary)", borderTop: "1px solid var(--border-subtle)", paddingTop: "0.45rem" }}>
                            {preview.breakdown.map((b) => (
                                <div key={b.lot_id} style={{ display: "flex", justifyContent: "space-between" }}>
                                    <span>{b.product_name} ({formatDateBR(b.deposit_date)})</span>
                                    <span className="mono">{formatBRL(b.net_received)}</span>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </form>
        </Modal>
    );
}

/* ======================== MODAL EDITAR BANCO ======================== */

interface EditBankModalProps {
    bank: CapitalBankItem | null;
    onClose: () => void;
    onSuccess: () => Promise<void>;
}

export function EditBankModal({ bank, onClose, onSuccess }: EditBankModalProps) {
    const { showToast } = useToast();
    const [name, setName] = useState("");
    const [color, setColor] = useState("#6366F1");
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (bank) {
            setName(bank.name);
            setColor(bank.brand_color || "#6366F1");
        }
    }, [bank]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!bank || !name.trim()) return;
        setSaving(true);
        try {
            const res = await authFetch("/api/capital/banks", {
                method: "PUT",
                body: JSON.stringify({ id: bank.id, name: name.trim(), brand_color: color }),
            });
            if (!res.ok) throw new Error("Erro ao atualizar instituição");
            showToast("Instituição atualizada!", "success");
            await onSuccess();
            onClose();
        } catch {
            showToast("Falha ao atualizar instituição.", "error");
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal
            isOpen={Boolean(bank)}
            onClose={onClose}
            title="Editar Instituição"
            size="sm"
            disableBackdropClose={saving}
            footer={
                <>
                    <button type="button" onClick={onClose} className="btn btn-secondary" disabled={saving}>
                        Cancelar
                    </button>
                    <button type="submit" form="edit-bank-form" className="btn btn-primary" disabled={saving}>
                        <Save size={15} /> {saving ? "Salvando..." : "Salvar"}
                    </button>
                </>
            }
        >
            <form id="edit-bank-form" onSubmit={handleSubmit}>
                <div className="form-group">
                    <label htmlFor="edit-bank-name" className="label">Nome da Instituição</label>
                    <input
                        id="edit-bank-name"
                        type="text"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        className="input"
                    />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                    <label htmlFor="edit-bank-color" className="label">Cor da Marca</label>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.65rem" }}>
                        <input
                            id="edit-bank-color"
                            type="color"
                            value={color}
                            onChange={(e) => setColor(e.target.value)}
                            style={{ width: 44, height: 38, borderRadius: "0.5rem", border: "1px solid var(--border-default)", background: "transparent", cursor: "pointer" }}
                        />
                        <span className="mono text-secondary">{color}</span>
                    </div>
                </div>
            </form>
        </Modal>
    );
}
