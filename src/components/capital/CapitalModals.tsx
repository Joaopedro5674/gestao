"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Plus, ArrowDownLeft, Save, Calculator, Sparkles, AlertTriangle } from "lucide-react";
import Modal from "@/components/ui/Modal";
import { authFetch } from "@/lib/authFetch";
import { useToast } from "@/components/ToastProvider";
import {
    formatBRL,
    formatCurrencyInput,
    formatNumberToInput,
    parseCurrencyInput,
} from "@/utils/formatters";
import { formatDateBR, getTodayBRT } from "@/utils/dateBrt";
import type {
    CapitalBankItem,
    CapitalBankSummary,
    CapitalLotSummary,
    CapitalRuleItem,
} from "./types";

/* ======================== MODAL NOVO APORTE ======================== */

interface AporteModalProps {
    isOpen: boolean;
    onClose: () => void;
    rules: CapitalRuleItem[];
    onSuccess: () => Promise<void>;
}

export function AporteModal({ isOpen, onClose, rules, onSuccess }: AporteModalProps) {
    const { showToast } = useToast();
    const todayStr = getTodayBRT();
    const [ruleId, setRuleId] = useState("");
    const [valorRaw, setValorRaw] = useState("");
    const [depositDate, setDepositDate] = useState(todayStr);
    const [notes, setNotes] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const prevOpenRef = useRef(false);

    useEffect(() => {
        if (isOpen && !prevOpenRef.current) {
            setRuleId(rules[0]?.id || "");
            setValorRaw("");
            setDepositDate(getTodayBRT());
            setNotes("");
        }
        prevOpenRef.current = isOpen;
    }, [isOpen, rules]);

    useEffect(() => {
        if (isOpen && !ruleId && rules.length > 0) {
            setRuleId(rules[0].id);
        }
    }, [isOpen, ruleId, rules]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const principal = parseCurrencyInput(valorRaw);
        if (!ruleId || principal <= 0) {
            showToast("Selecione o produto e informe um valor válido.", "error");
            return;
        }
        if (depositDate > todayStr) {
            showToast("A data do aporte não pode ser futura.", "error");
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
                            max={todayStr}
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

/* ======================== MODAL RESGATE COM OTIMIZADOR FISCAL ======================== */

interface ResgatePreview {
    totals: {
        strategy: "FIFO" | "MIN_TAX";
        amount_requested: number;
        total_principal_withdrawn: number;
        total_gross_yield: number;
        total_iof_paid: number;
        total_ir_paid: number;
        total_taxes_paid: number;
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
    tax_warnings?: string[];
    optimizer?: {
        fifo_taxes: number;
        min_tax_taxes: number;
        potential_savings: number;
    };
}

interface ResgateModalProps {
    isOpen: boolean;
    onClose: () => void;
    banks: CapitalBankSummary[];
    lots: CapitalLotSummary[];
    initialLot?: CapitalLotSummary | null;
    hideValues: boolean;
    onSuccess: () => Promise<void>;
}

export function ResgateModal({
    isOpen,
    onClose,
    banks,
    lots,
    initialLot,
    hideValues,
    onSuccess,
}: ResgateModalProps) {
    const { showToast } = useToast();
    const todayStr = getTodayBRT();
    const activeBanks = useMemo(() => banks.filter((b) => b.net_balance > 0), [banks]);

    const [bankId, setBankId] = useState("");
    const [productFilterId, setProductFilterId] = useState<string>("ALL");
    const [lotFilterId, setLotFilterId] = useState<string>("ALL");
    const [strategy, setStrategy] = useState<"FIFO" | "MIN_TAX">("MIN_TAX");
    const [valorRaw, setValorRaw] = useState("");
    const [withdrawalDate, setWithdrawalDate] = useState(todayStr);
    const [preview, setPreview] = useState<ResgatePreview | null>(null);
    const [loadingPreview, setLoadingPreview] = useState(false);
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        if (isOpen) {
            if (initialLot) {
                setBankId(initialLot.bank_id);
                setProductFilterId(initialLot.product_id);
                setLotFilterId(initialLot.lot_id);
            } else {
                setBankId(activeBanks[0]?.id || "");
                setProductFilterId("ALL");
                setLotFilterId("ALL");
            }
            setStrategy("MIN_TAX");
            setValorRaw("");
            setWithdrawalDate(getTodayBRT());
            setPreview(null);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, initialLot?.lot_id]);

    const bankLots = useMemo(
        () => lots.filter((l) => l.bank_id === bankId && l.net_balance > 0),
        [lots, bankId]
    );

    const bankProducts = useMemo(() => {
        const map = new Map<string, { id: string; name: string; net_balance: number; count: number }>();
        for (const l of bankLots) {
            const existing = map.get(l.product_id);
            if (existing) {
                existing.net_balance = Math.round((existing.net_balance + l.net_balance) * 100) / 100;
                existing.count += 1;
            } else {
                map.set(l.product_id, {
                    id: l.product_id,
                    name: l.product_name,
                    net_balance: l.net_balance,
                    count: 1,
                });
            }
        }
        return Array.from(map.values()).sort((a, b) => b.net_balance - a.net_balance);
    }, [bankLots]);

    const scopedLots = useMemo(
        () =>
            productFilterId === "ALL"
                ? bankLots
                : bankLots.filter((l) => l.product_id === productFilterId),
        [bankLots, productFilterId]
    );

    const maxAvailable = useMemo(() => {
        if (lotFilterId !== "ALL") {
            const target = scopedLots.find((l) => l.lot_id === lotFilterId);
            return target?.net_balance ?? 0;
        }
        if (productFilterId !== "ALL") {
            const targetProd = bankProducts.find((p) => p.id === productFilterId);
            return targetProd?.net_balance ?? 0;
        }
        const b = activeBanks.find((x) => x.id === bankId);
        return b?.net_balance ?? 0;
    }, [lotFilterId, productFilterId, scopedLots, bankProducts, activeBanks, bankId]);

    const runPreview = async (overrideStrategy?: "FIFO" | "MIN_TAX") => {
        const amount = parseCurrencyInput(valorRaw);
        const effStrategy = overrideStrategy || strategy;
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
                    product_id: productFilterId !== "ALL" ? productFilterId : undefined,
                    lot_id: lotFilterId !== "ALL" ? lotFilterId : undefined,
                    strategy: effStrategy,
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
                    product_id: productFilterId !== "ALL" ? productFilterId : undefined,
                    lot_id: lotFilterId !== "ALL" ? lotFilterId : undefined,
                    strategy,
                    amount,
                    withdrawal_date: withdrawalDate,
                    preview: false,
                }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Falha ao efetuar resgate");
            showToast("Resgate efetivado e saldo atualizado!", "success");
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
            title="Efetuar Resgate & Otimizador Fiscal"
            subtitle="Compare FIFO tradicional vs Menor Imposto (IOF + IR) antes de confirmar."
            size="md"
            disableBackdropClose={submitting}
            footer={
                <>
                    <button type="button" onClick={onClose} className="btn btn-secondary" disabled={submitting}>
                        Cancelar
                    </button>
                    <button
                        type="button"
                        onClick={() => void runPreview()}
                        className="btn btn-secondary"
                        disabled={loadingPreview || submitting || activeBanks.length === 0}
                    >
                        <Calculator size={15} /> {loadingPreview ? "Simulando..." : "Simular Impostos"}
                    </button>
                    <button
                        type="submit"
                        form="capital-resgate-form"
                        className="btn btn-danger"
                        disabled={submitting || activeBanks.length === 0}
                    >
                        <ArrowDownLeft size={15} /> {submitting ? "Processando..." : "Confirmar Resgate"}
                    </button>
                </>
            }
        >
            <form id="capital-resgate-form" onSubmit={handleConfirm} style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                    <label htmlFor="resg-bank" className="label">Instituição de Origem *</label>
                    <select
                        id="resg-bank"
                        value={bankId}
                        onChange={(e) => {
                            setBankId(e.target.value);
                            setProductFilterId("ALL");
                            setLotFilterId("ALL");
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
                                    {b.name} — Disponível: {formatBRL(b.net_balance, { hide: hideValues })}
                                </option>
                            ))
                        )}
                    </select>
                </div>

                {bankProducts.length > 1 && (
                    <div className="form-group" style={{ marginBottom: 0 }}>
                        <label htmlFor="resg-product" className="label">Caixinha / Produto</label>
                        <select
                            id="resg-product"
                            value={productFilterId}
                            onChange={(e) => {
                                setProductFilterId(e.target.value);
                                setLotFilterId("ALL");
                                setPreview(null);
                            }}
                            className="select"
                        >
                            <option value="ALL">
                                Todas as caixinhas desta instituição ({bankLots.length} lotes)
                            </option>
                            {bankProducts.map((p) => (
                                <option key={p.id} value={p.id}>
                                    {p.name} — {formatBRL(p.net_balance, { hide: hideValues })} ({p.count} {p.count === 1 ? "lote" : "lotes"})
                                </option>
                            ))}
                        </select>
                    </div>
                )}

                {scopedLots.length > 1 && (
                    <div className="form-group" style={{ marginBottom: 0 }}>
                        <label htmlFor="resg-lot" className="label">Escopo de Lotes</label>
                        <select
                            id="resg-lot"
                            value={lotFilterId}
                            onChange={(e) => {
                                setLotFilterId(e.target.value);
                                setPreview(null);
                            }}
                            className="select"
                        >
                            <option value="ALL">
                                {productFilterId === "ALL"
                                    ? `Todos os lotes desta instituição (${scopedLots.length})`
                                    : `Todos os lotes desta caixinha (${scopedLots.length})`}
                            </option>
                            {scopedLots.map((l) => (
                                <option key={l.lot_id} value={l.lot_id}>
                                    {l.product_name} ({formatDateBR(l.deposit_date)}) — {formatBRL(l.net_balance, { hide: hideValues })}
                                </option>
                            ))}
                        </select>
                    </div>
                )}

                {lotFilterId === "ALL" && scopedLots.length > 1 && (
                    <div>
                        <span className="label">Estratégia de Seleção de Lotes</span>
                        <div className="tabs-bar" style={{ width: "100%" }}>
                            <button
                                type="button"
                                onClick={() => {
                                    setStrategy("MIN_TAX");
                                    if (preview) void runPreview("MIN_TAX");
                                }}
                                className={`tab-btn ${strategy === "MIN_TAX" ? "tab-btn-active" : ""}`}
                                style={{ flex: 1 }}
                            >
                                <Sparkles size={13} /> Menor Imposto
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setStrategy("FIFO");
                                    if (preview) void runPreview("FIFO");
                                }}
                                className={`tab-btn ${strategy === "FIFO" ? "tab-btn-active" : ""}`}
                                style={{ flex: 1 }}
                            >
                                FIFO (Mais Antigos)
                            </button>
                        </div>
                    </div>
                )}

                <div className="grid-2" style={{ gap: "0.75rem" }}>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <label htmlFor="resg-val" className="label" style={{ marginBottom: 0 }}>
                                Valor Líquido (R$) *
                            </label>
                            {maxAvailable > 0 && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setValorRaw(formatNumberToInput(maxAvailable));
                                        setPreview(null);
                                    }}
                                    style={{
                                        fontSize: "0.72rem",
                                        fontWeight: 700,
                                        color: "var(--accent-hover)",
                                        cursor: "pointer",
                                    }}
                                >
                                    Resgatar Tudo (100%)
                                </button>
                            )}
                        </div>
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
                            style={{ marginTop: "0.35rem" }}
                        />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                        <label htmlFor="resg-date" className="label">Data do Resgate *</label>
                        <input
                            id="resg-date"
                            type="date"
                            max={todayStr}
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
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
                        {preview.optimizer && preview.optimizer.potential_savings > 0.01 && (
                            <div
                                className="card-subtle"
                                style={{
                                    borderColor: "var(--success-border)",
                                    background: "var(--success-soft)",
                                    fontSize: "0.8rem",
                                    color: "var(--success)",
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "0.45rem",
                                }}
                            >
                                <Sparkles size={15} style={{ flexShrink: 0 }} />
                                <span>
                                    {strategy === "MIN_TAX"
                                        ? `Otimizador ativo! Você economiza ${formatBRL(preview.optimizer.potential_savings, { hide: hideValues })} em impostos frente ao FIFO (${formatBRL(preview.optimizer.fifo_taxes, { hide: hideValues })} → ${formatBRL(preview.optimizer.min_tax_taxes, { hide: hideValues })}).`
                                        : `Dica: trocando para "Menor Imposto" você economiza ${formatBRL(preview.optimizer.potential_savings, { hide: hideValues })} em IOF+IR neste resgate!`}
                                </span>
                            </div>
                        )}

                        {preview.tax_warnings && preview.tax_warnings.length > 0 && (
                            <div
                                className="card-subtle"
                                style={{
                                    borderColor: "var(--warning-border)",
                                    background: "var(--warning-soft)",
                                    fontSize: "0.79rem",
                                    color: "var(--warning)",
                                    display: "flex",
                                    flexDirection: "column",
                                    gap: "0.25rem",
                                }}
                            >
                                {preview.tax_warnings.map((w, i) => (
                                    <div key={i} style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
                                        <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                                        <span>{w}</span>
                                    </div>
                                ))}
                            </div>
                        )}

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
                                Simulação {strategy === "MIN_TAX" ? "Menor Imposto" : "FIFO"} ({preview.totals.lots_affected} lote(s))
                            </div>
                            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: "0.4rem", fontSize: "0.8rem" }}>
                                <span>Principal: <strong className="mono">{formatBRL(preview.totals.total_principal_withdrawn, { hide: hideValues })}</strong></span>
                                <span>Lucro Bruto: <strong className="mono text-success">{formatBRL(preview.totals.total_gross_yield, { hide: hideValues })}</strong></span>
                                <span>IOF Retido: <strong className="mono text-warning">{formatBRL(preview.totals.total_iof_paid, { hide: hideValues })}</strong></span>
                                <span>IR Retido: <strong className="mono text-warning">{formatBRL(preview.totals.total_ir_paid, { hide: hideValues })}</strong></span>
                            </div>
                            <div style={{ fontSize: "0.76rem", color: "var(--text-secondary)", borderTop: "1px solid var(--border-subtle)", paddingTop: "0.45rem" }}>
                                {preview.breakdown.map((b) => (
                                    <div key={b.lot_id} style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem" }}>
                                        <span>{b.product_name} ({formatDateBR(b.deposit_date)})</span>
                                        <span className="mono">{formatBRL(b.net_received, { hide: hideValues })}</span>
                                    </div>
                                ))}
                            </div>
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
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || "Erro ao atualizar instituição");
            showToast("Instituição atualizada!", "success");
            await onSuccess();
            onClose();
        } catch (err) {
            showToast(err instanceof Error ? err.message : "Falha ao atualizar instituição.", "error");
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

/* ======================== MODAL EDITAR REGRA / PRODUTO ======================== */

interface EditRuleModalProps {
    rule: CapitalRuleItem | null;
    onClose: () => void;
    onSuccess: () => Promise<void>;
}

export function EditRuleModal({ rule, onClose, onSuccess }: EditRuleModalProps) {
    const { showToast } = useToast();
    const [productName, setProductName] = useState("");
    const [cdiPct, setCdiPct] = useState("100");
    const [tierCapRaw, setTierCapRaw] = useState("");
    const [excessPct, setExcessPct] = useState("100");
    const [maturityDaysRaw, setMaturityDaysRaw] = useState("");
    const [taxRegime, setTaxRegime] = useState<"STANDARD" | "NO_IOF" | "EXEMPT">("STANDARD");
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (rule) {
            setProductName(rule.product?.name || "");
            setCdiPct(String(rule.indexer_percentage ?? 100));
            setTierCapRaw(
                rule.tier_cap_limit != null && Number(rule.tier_cap_limit) > 0
                    ? formatNumberToInput(Number(rule.tier_cap_limit))
                    : ""
            );
            setExcessPct(
                rule.tier_secondary_percentage != null ? String(rule.tier_secondary_percentage) : "100"
            );
            setMaturityDaysRaw(
                rule.product?.maturity_days != null && Number(rule.product.maturity_days) > 0
                    ? String(rule.product.maturity_days)
                    : ""
            );
            setTaxRegime(rule.tax_regime || "STANDARD");
        }
    }, [rule]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!rule || !productName.trim()) return;
        setSaving(true);
        try {
            const tierCap = parseCurrencyInput(tierCapRaw);
            const parsedExcess = excessPct.trim() === "" ? 100 : Number(excessPct);
            const res = await authFetch("/api/capital/rules", {
                method: "PUT",
                body: JSON.stringify({
                    product_id: rule.product?.id || rule.product_id,
                    product_name: productName.trim(),
                    indexer_percentage: Number(cdiPct) || 100,
                    tier_cap_limit: tierCap > 0 ? tierCap : null,
                    tier_secondary_percentage: tierCap > 0 ? (Number.isFinite(parsedExcess) ? parsedExcess : 100) : null,
                    tax_regime: taxRegime,
                    maturity_days: maturityDaysRaw.trim() ? Math.floor(Number(maturityDaysRaw)) : null,
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || "Erro ao atualizar produto");
            showToast("Nova versão da regra salva! Lotes antigos preservados.", "success");
            await onSuccess();
            onClose();
        } catch (err) {
            showToast(err instanceof Error ? err.message : "Falha ao salvar regra.", "error");
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal
            isOpen={Boolean(rule)}
            onClose={onClose}
            title="Editar Produto / Faixa CDI"
            subtitle="Salva uma nova versão da regra para futuros aportes sem distorcer lotes antigos."
            size="sm"
            disableBackdropClose={saving}
            footer={
                <>
                    <button type="button" onClick={onClose} className="btn btn-secondary" disabled={saving}>
                        Cancelar
                    </button>
                    <button type="submit" form="edit-rule-form" className="btn btn-primary" disabled={saving}>
                        <Save size={15} /> {saving ? "Salvando..." : "Salvar Regra"}
                    </button>
                </>
            }
        >
            <form id="edit-rule-form" onSubmit={handleSubmit}>
                <div className="form-group">
                    <label htmlFor="edit-rule-name" className="label">Nome do Produto *</label>
                    <input
                        id="edit-rule-name"
                        type="text"
                        required
                        value={productName}
                        onChange={(e) => setProductName(e.target.value)}
                        className="input"
                    />
                </div>
                <div className="grid-3" style={{ gap: "0.65rem" }}>
                    <div className="form-group">
                        <label htmlFor="edit-rule-cdi" className="label">% CDI *</label>
                        <input
                            id="edit-rule-cdi"
                            type="number"
                            step="0.5"
                            min="1"
                            required
                            value={cdiPct}
                            onChange={(e) => setCdiPct(e.target.value)}
                            className="input mono"
                        />
                    </div>
                    <div className="form-group">
                        <label htmlFor="edit-rule-cap" className="label">Teto (R$)</label>
                        <input
                            id="edit-rule-cap"
                            type="text"
                            inputMode="decimal"
                            placeholder="Opcional"
                            value={tierCapRaw}
                            onChange={(e) => setTierCapRaw(formatCurrencyInput(e.target.value))}
                            className="input mono"
                        />
                    </div>
                    <div className="form-group">
                        <label htmlFor="edit-rule-exc" className="label">% Exc.</label>
                        <input
                            id="edit-rule-exc"
                            type="number"
                            step="0.5"
                            min="0"
                            value={excessPct}
                            onChange={(e) => setExcessPct(e.target.value)}
                            className="input mono"
                        />
                    </div>
                </div>
                <div className="form-group">
                    <label htmlFor="edit-rule-tax" className="label">Regime Tributário</label>
                    <select
                        id="edit-rule-tax"
                        value={taxRegime}
                        onChange={(e) => setTaxRegime(e.target.value as "STANDARD" | "NO_IOF" | "EXEMPT")}
                        className="select"
                    >
                        <option value="STANDARD">Padrão Renda Fixa (IOF 30d + IR Regressivo)</option>
                        <option value="NO_IOF">Isento de IOF (apenas IR Regressivo)</option>
                        <option value="EXEMPT">Isento Total (LCI / LCA — 0% IOF e 0% IR)</option>
                    </select>
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                    <label htmlFor="edit-rule-maturity" className="label">Vencimento do Título (dias corridos)</label>
                    <input
                        id="edit-rule-maturity"
                        type="number"
                        min="1"
                        max="7300"
                        placeholder="Ex: 730 (2 anos Nubank) ou vazio"
                        value={maturityDaysRaw}
                        onChange={(e) => setMaturityDaysRaw(e.target.value)}
                        className="input mono"
                    />
                    <div className="field-hint">
                        Avisa automaticamente no Painel, Calendário e WhatsApp quando o lote estiver perto de vencer e reaplicar.
                    </div>
                </div>
            </form>
        </Modal>
    );
}
