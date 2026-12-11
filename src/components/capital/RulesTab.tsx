"use client";

import React, { useEffect, useState } from "react";
import { Plus, Edit3, Trash2, Landmark, ShieldCheck } from "lucide-react";
import { authFetch } from "@/lib/authFetch";
import { useToast } from "@/components/ToastProvider";
import { formatBRL, formatCurrencyInput, parseCurrencyInput } from "@/utils/formatters";
import type { CapitalBankItem, CapitalRuleItem } from "./types";

interface RulesTabProps {
    banks: CapitalBankItem[];
    rules: CapitalRuleItem[];
    onEditBank: (bank: CapitalBankItem) => void;
    onEditRule: (rule: CapitalRuleItem) => void;
    onRequestDeleteBank: (bank: CapitalBankItem) => void;
    onRequestDeleteRule: (rule: CapitalRuleItem) => void;
    onSuccessRefresh: () => Promise<void>;
}

export default function RulesTab({
    banks,
    rules,
    onEditBank,
    onEditRule,
    onRequestDeleteBank,
    onRequestDeleteRule,
    onSuccessRefresh,
}: RulesTabProps) {
    const { showToast } = useToast();

    // Novo Banco
    const [bankName, setBankName] = useState("");
    const [bankColor, setBankColor] = useState("#6366F1");
    const [savingBank, setSavingBank] = useState(false);

    // Novo Produto/Regra
    const [ruleBankId, setRuleBankId] = useState(banks[0]?.id || "");
    const [productName, setProductName] = useState("");
    const [cdiPct, setCdiPct] = useState("100");
    const [tierCapRaw, setTierCapRaw] = useState("");
    const [excessPct, setExcessPct] = useState("100");
    const [maturityDaysRaw, setMaturityDaysRaw] = useState("");
    const [taxRegime, setTaxRegime] = useState<"STANDARD" | "NO_IOF" | "EXEMPT">("STANDARD");
    const [savingRule, setSavingRule] = useState(false);

    // Mantém ruleBankId sempre sincronizado com bancos ativos
    useEffect(() => {
        if (!banks.some((b) => b.id === ruleBankId)) {
            setRuleBankId(banks[0]?.id || "");
        }
    }, [banks, ruleBankId]);

    const handleCreateBank = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!bankName.trim()) return;
        setSavingBank(true);
        try {
            const res = await authFetch("/api/capital/banks", {
                method: "POST",
                body: JSON.stringify({ name: bankName.trim(), brand_color: bankColor }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Falha ao cadastrar banco");
            setBankName("");
            showToast("Instituição cadastrada!", "success");
            await onSuccessRefresh();
        } catch (err) {
            showToast(err instanceof Error ? err.message : "Erro ao cadastrar banco.", "error");
        } finally {
            setSavingBank(false);
        }
    };

    const handleCreateRule = async (e: React.FormEvent) => {
        e.preventDefault();
        const targetBank = ruleBankId || banks[0]?.id;
        if (!targetBank || !productName.trim()) {
            showToast("Selecione o banco e informe o nome do produto.", "error");
            return;
        }
        setSavingRule(true);
        try {
            const tierCap = parseCurrencyInput(tierCapRaw);
            const parsedExcess = excessPct.trim() === "" ? 100 : Number(excessPct);
            const res = await authFetch("/api/capital/rules", {
                method: "POST",
                body: JSON.stringify({
                    bank_id: targetBank,
                    product_name: productName.trim(),
                    indexer_percentage: Number(cdiPct) || 100,
                    tier_cap_limit: tierCap > 0 ? tierCap : null,
                    tier_secondary_percentage: tierCap > 0 ? (Number.isFinite(parsedExcess) ? parsedExcess : 100) : null,
                    tax_regime: taxRegime,
                    maturity_days: maturityDaysRaw.trim() ? Math.floor(Number(maturityDaysRaw)) : null,
                }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Falha ao cadastrar produto");
            setProductName("");
            setTierCapRaw("");
            setMaturityDaysRaw("");
            showToast("Produto e regra cadastrados!", "success");
            await onSuccessRefresh();
        } catch (err) {
            showToast(err instanceof Error ? err.message : "Erro ao cadastrar produto.", "error");
        } finally {
            setSavingRule(false);
        }
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
            <div className="grid-2">
                {/* Cadastrar Banco */}
                <form onSubmit={handleCreateBank} className="card">
                    <h3 style={{ fontSize: "0.98rem", marginBottom: "0.85rem" }}>Cadastrar Nova Instituição</h3>
                    <div className="form-group">
                        <label htmlFor="new-bank-name" className="label">Nome do Banco / Corretora *</label>
                        <input
                            id="new-bank-name"
                            type="text"
                            required
                            placeholder="Ex: Nubank, Mercado Pago, BTG..."
                            value={bankName}
                            onChange={(e) => setBankName(e.target.value)}
                            className="input"
                        />
                    </div>
                    <div className="form-group">
                        <label htmlFor="new-bank-color" className="label">Cor de Identificação</label>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.65rem" }}>
                            <input
                                id="new-bank-color"
                                type="color"
                                value={bankColor}
                                onChange={(e) => setBankColor(e.target.value)}
                                style={{ width: 44, height: 38, borderRadius: "0.5rem", border: "1px solid var(--border-default)", background: "transparent", cursor: "pointer" }}
                            />
                            <span className="mono text-secondary" style={{ fontSize: "0.82rem" }}>{bankColor}</span>
                        </div>
                    </div>
                    <button type="submit" className="btn btn-primary btn-sm" disabled={savingBank}>
                        <Plus size={14} /> {savingBank ? "Cadastrando..." : "Adicionar Instituição"}
                    </button>
                </form>

                {/* Cadastrar Produto / Regra */}
                <form onSubmit={handleCreateRule} className="card">
                    <h3 style={{ fontSize: "0.98rem", marginBottom: "0.85rem" }}>Cadastrar Produto / Faixa CDI</h3>
                    <div className="grid-2" style={{ gap: "0.65rem" }}>
                        <div className="form-group">
                            <label htmlFor="rule-bank" className="label">Instituição *</label>
                            <select
                                id="rule-bank"
                                value={ruleBankId}
                                onChange={(e) => setRuleBankId(e.target.value)}
                                className="select"
                            >
                                {banks.map((b) => (
                                    <option key={b.id} value={b.id}>
                                        {b.name}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="form-group">
                            <label htmlFor="rule-prod" className="label">Nome do Produto *</label>
                            <input
                                id="rule-prod"
                                type="text"
                                required
                                placeholder="Ex: Caixinha Turbo, Cofrinho..."
                                value={productName}
                                onChange={(e) => setProductName(e.target.value)}
                                className="input"
                            />
                        </div>
                    </div>

                    <div className="grid-3" style={{ gap: "0.65rem" }}>
                        <div className="form-group">
                            <label htmlFor="rule-cdi" className="label">% CDI 1ª Faixa *</label>
                            <input
                                id="rule-cdi"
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
                            <label htmlFor="rule-cap" className="label">Teto 1ª Faixa (R$)</label>
                            <input
                                id="rule-cap"
                                type="text"
                                inputMode="decimal"
                                placeholder="Opcional"
                                value={tierCapRaw}
                                onChange={(e) => setTierCapRaw(formatCurrencyInput(e.target.value))}
                                className="input mono"
                            />
                        </div>
                        <div className="form-group">
                            <label htmlFor="rule-exc" className="label">% CDI Excedente</label>
                            <input
                                id="rule-exc"
                                type="number"
                                step="0.5"
                                min="0"
                                value={excessPct}
                                onChange={(e) => setExcessPct(e.target.value)}
                                className="input mono"
                            />
                        </div>
                    </div>

                    <div className="grid-2" style={{ gap: "0.65rem" }}>
                        <div className="form-group">
                            <label htmlFor="rule-tax" className="label">Regime Tributário</label>
                            <select
                                id="rule-tax"
                                value={taxRegime}
                                onChange={(e) => setTaxRegime(e.target.value as "STANDARD" | "NO_IOF" | "EXEMPT")}
                                className="select"
                            >
                                <option value="STANDARD">Padrão Renda Fixa (IOF 30d + IR Regressivo)</option>
                                <option value="NO_IOF">Isento de IOF (apenas IR Regressivo)</option>
                                <option value="EXEMPT">Isento Total (LCI / LCA — 0% IOF e 0% IR)</option>
                            </select>
                        </div>
                        <div className="form-group">
                            <label htmlFor="rule-maturity" className="label">Vencimento RDB/CDB (dias)</label>
                            <input
                                id="rule-maturity"
                                type="number"
                                min="1"
                                max="7300"
                                placeholder="Ex: 730 (2 anos) ou vazio"
                                value={maturityDaysRaw}
                                onChange={(e) => setMaturityDaysRaw(e.target.value)}
                                className="input mono"
                            />
                        </div>
                    </div>

                    <button type="submit" className="btn btn-primary btn-sm" disabled={savingRule || banks.length === 0}>
                        <Plus size={14} /> {savingRule ? "Salvando..." : "Salvar Produto"}
                    </button>
                </form>
            </div>

            {/* Lista de Instituições e Produtos */}
            <div className="card">
                <h3 style={{ fontSize: "1rem", marginBottom: "1rem" }}>Instituições & Produtos Cadastrados</h3>
                {banks.length === 0 ? (
                    <div className="empty-state" style={{ padding: "1.75rem" }}>
                        <div className="empty-state-icon"><Landmark size={20} /></div>
                        <div style={{ fontWeight: 600 }}>Nenhuma instituição cadastrada</div>
                    </div>
                ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
                        {banks.map((bank) => {
                            const bankRules = rules.filter((r) => r.bank?.id === bank.id || r.product?.bank_id === bank.id);
                            return (
                                <div
                                    key={bank.id}
                                    className="card-subtle"
                                    style={{ borderLeft: `3px solid ${bank.brand_color || "var(--accent)"}` }}
                                >
                                    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "0.6rem" }}>
                                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap", minWidth: 0, flex: "1 1 160px" }}>
                                            <span
                                                style={{
                                                    width: 10,
                                                    height: 10,
                                                    borderRadius: "50%",
                                                    flexShrink: 0,
                                                    background: bank.brand_color || "var(--accent)",
                                                }}
                                            />
                                            <strong style={{ wordBreak: "break-word" }}>{bank.name}</strong>
                                            <span className="badge badge-neutral mono">
                                                {bankRules.length} {bankRules.length === 1 ? "produto" : "produtos"}
                                            </span>
                                        </div>
                                        <div style={{ display: "flex", gap: "0.35rem", flexShrink: 0 }}>
                                            <button
                                                type="button"
                                                onClick={() => onEditBank(bank)}
                                                className="btn btn-secondary btn-sm"
                                            >
                                                <Edit3 size={13} /> Editar
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => onRequestDeleteBank(bank)}
                                                className="btn btn-danger-outline btn-sm"
                                                aria-label={`Remover ${bank.name}`}
                                            >
                                                <Trash2 size={13} />
                                            </button>
                                        </div>
                                    </div>

                                    {bankRules.length > 0 && (
                                        <div style={{ marginTop: "0.75rem", display: "flex", flexDirection: "column", gap: "0.45rem" }}>
                                            {bankRules.map((rule) => (
                                                <div
                                                    key={rule.id}
                                                    style={{
                                                        display: "flex",
                                                        flexWrap: "wrap",
                                                        alignItems: "center",
                                                        justifyContent: "space-between",
                                                        gap: "0.5rem",
                                                        padding: "0.55rem 0.75rem",
                                                        borderRadius: "0.55rem",
                                                        background: "var(--bg-surface)",
                                                        border: "1px solid var(--border-subtle)",
                                                    }}
                                                >
                                                    <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                                                        <span style={{ fontWeight: 600, fontSize: "0.86rem" }}>
                                                            {rule.product?.name || "Produto"}
                                                        </span>
                                                        <span className="badge badge-accent mono">{rule.indexer_percentage}% CDI</span>
                                                        {rule.tier_cap_limit != null && Number(rule.tier_cap_limit) > 0 && (
                                                            <span className="badge badge-violet mono">
                                                                Até {formatBRL(Number(rule.tier_cap_limit))} → {rule.tier_secondary_percentage ?? 100}%
                                                            </span>
                                                        )}
                                                        <span className={`badge ${rule.tax_regime === "EXEMPT" ? "badge-success" : rule.tax_regime === "NO_IOF" ? "badge-info" : "badge-neutral"}`}>
                                                            <ShieldCheck size={11} />
                                                            {rule.tax_regime === "EXEMPT"
                                                                ? "Isento IOF/IR"
                                                                : rule.tax_regime === "NO_IOF"
                                                                    ? "Sem IOF"
                                                                    : "IOF + IR"}
                                                        </span>
                                                        {rule.product?.maturity_days && Number(rule.product.maturity_days) > 0 && (
                                                            <span className="badge badge-neutral mono">
                                                                Venc. {rule.product.maturity_days}d
                                                            </span>
                                                        )}
                                                    </div>

                                                    <div style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
                                                        <button
                                                            type="button"
                                                            onClick={() => onEditRule(rule)}
                                                            className="btn btn-ghost btn-sm"
                                                            aria-label="Editar produto"
                                                            style={{ padding: "0.3rem 0.45rem" }}
                                                        >
                                                            <Edit3 size={13} />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => onRequestDeleteRule(rule)}
                                                            className="btn btn-ghost btn-sm"
                                                            aria-label="Excluir produto"
                                                            style={{ color: "var(--danger)", padding: "0.3rem" }}
                                                        >
                                                            <Trash2 size={14} />
                                                        </button>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}
