"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
    ArrowLeft,
    Banknote,
    CreditCard,
    Save,
    Trash2,
    AlertTriangle,
    Calendar,
} from "lucide-react";
import { useApp } from "@/context/AppContext";
import DeleteConfirmModal from "./DeleteConfirmModal";
import type { Emprestimo } from "@/types";
import {
    addDaysYmd,
    formatDateBR,
    getTodayBRT,
} from "@/utils/dateBrt";
import {
    formatBRL,
    formatCurrencyInput,
    formatNumberToInput,
    formatPhoneBR,
    parseCurrencyInput,
    roundMoney,
} from "@/utils/formatters";
import {
    calcularCronogramaCartao,
    calcularFinanceiroCartao,
    calcularFinanceiroComum,
    gerarCronogramaParcelas,
} from "@/utils/loanEngine";

interface LoanFormProps {
    mode: "create" | "edit";
    initialType?: "comum" | "cartao";
    loan?: Emprestimo;
}

export default function LoanForm({ mode, initialType = "comum", loan }: LoanFormProps) {
    const router = useRouter();
    const { nisCalendar, adicionarEmprestimo, atualizarEmprestimo, deletarEmprestimo } = useApp();

    const todayStr = getTodayBRT();

    const [tipo, setTipo] = useState<"comum" | "cartao">(loan?.tipo || initialType);
    const [clienteNome, setClienteNome] = useState(loan?.cliente_nome || "");
    const [telefone, setTelefone] = useState(formatPhoneBR(loan?.telefone || ""));
    const [valorRaw, setValorRaw] = useState(loan ? formatNumberToInput(loan.valor_emprestado) : "");
    const [dataInicio, setDataInicio] = useState(loan?.data_inicio?.slice(0, 10) || todayStr);

    // Comum
    const [dataFim, setDataFim] = useState(loan?.data_fim?.slice(0, 10) || addDaysYmd(todayStr, 30));
    const [taxaMensal, setTaxaMensal] = useState(loan ? String(loan.juros_mensal) : "10");
    const [cobrancaMensal, setCobrancaMensal] = useState(Boolean(loan?.cobranca_mensal));

    // Cartão / NIS
    const [cartaoSenha, setCartaoSenha] = useState(loan?.cartao_senha || "");
    const [retiradaRaw, setRetiradaRaw] = useState(
        loan?.cartao_valor_retirada ? formatNumberToInput(loan.cartao_valor_retirada) : ""
    );
    const [finalNis, setFinalNis] = useState(loan?.cartao_final_nis ?? 1);
    const [qtdMeses, setQtdMeses] = useState(loan?.cartao_quantidade_meses ?? 6);

    // Extras
    const [numeroCheque, setNumeroCheque] = useState(loan?.numero_cheque || "");
    const [observacoes, setObservacoes] = useState(loan?.observacoes || "");

    const [submitting, setSubmitting] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [deleteOpen, setDeleteOpen] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const principal = parseCurrencyInput(valorRaw);
    const rateNum = Math.max(0, parseFloat(taxaMensal.replace(",", ".")) || 0);
    const retiradaNum = parseCurrencyInput(retiradaRaw);

    const preview = useMemo(() => {
        if (tipo === "cartao") {
            const fin = calcularFinanceiroCartao(principal, retiradaNum, qtdMeses);
            const cron = calcularCronogramaCartao(dataInicio, finalNis, qtdMeses, retiradaNum, nisCalendar);
            return {
                isCartao: true,
                days: cron.dias,
                dataFim: cron.dataFim,
                totalInterest: fin.profit,
                totalReceive: fin.total,
                rateMonthly: fin.monthlyEquivalentRate,
                isLoss: fin.isLoss,
                isValidDates: true,
                installments: cron.installments,
            };
        }

        const fin = calcularFinanceiroComum(principal, rateNum, dataInicio, dataFim);
        const installments = cobrancaMensal && fin.isValidDates
            ? gerarCronogramaParcelas({
                tipo: "comum",
                cobrancaMensal: true,
                valorEmprestado: principal,
                jurosMensal: rateNum,
                dataInicio,
                dataFim,
                nisCalendar,
            })
            : [];

        return {
            isCartao: false,
            days: fin.days,
            dataFim,
            totalInterest: fin.totalInterest,
            totalReceive: fin.totalReceive,
            rateMonthly: rateNum,
            isLoss: false,
            isValidDates: fin.isValidDates,
            installments,
        };
    }, [tipo, principal, retiradaNum, qtdMeses, dataInicio, dataFim, finalNis, rateNum, cobrancaMensal, nisCalendar]);

    if (mode === "edit" && loan?.status === "pago") {
        return (
            <div className="page-shell page-shell-narrow">
                <div className="empty-state">
                    <div className="empty-state-icon" style={{ color: "var(--warning)" }}>
                        <AlertTriangle size={22} />
                    </div>
                    <div style={{ fontWeight: 700 }}>Contrato já finalizado</div>
                    <p style={{ fontSize: "0.86rem" }}>
                        Para preservar o histórico contábil, empréstimos quitados não podem ser editados diretamente. Reabra o contrato na tela de detalhes se precisar corrigi-lo.
                    </p>
                    <button type="button" onClick={() => router.push(`/loans/${loan.id}`)} className="btn btn-primary btn-sm" style={{ marginTop: "0.5rem" }}>
                        Ver Detalhes do Contrato
                    </button>
                </div>
            </div>
        );
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);

        if (!clienteNome.trim()) {
            setError("Informe o nome do cliente.");
            return;
        }
        if (principal <= 0) {
            setError("Informe um valor emprestado maior que zero.");
            return;
        }
        if (tipo === "cartao") {
            if (retiradaNum <= 0) {
                setError("Informe o valor da retirada mensal.");
                return;
            }
            if (qtdMeses < 1) {
                setError("Informe pelo menos 1 mês de retirada.");
                return;
            }
        } else {
            if (!preview.isValidDates) {
                setError("A data de vencimento deve ser posterior à data de início.");
                return;
            }
        }

        setSubmitting(true);
        try {
            const payload = {
                cliente_nome: clienteNome.trim(),
                telefone: telefone.trim() || null,
                valor_emprestado: roundMoney(principal),
                juros_mensal: roundMoney(preview.rateMonthly),
                dias_contratados: Math.max(1, preview.days),
                juros_total_contratado: roundMoney(Math.max(0, preview.totalInterest)),
                data_inicio: dataInicio,
                data_fim: preview.dataFim,
                status: (loan?.status || "ativo") as "ativo" | "pago",
                tipo,
                cobranca_mensal: tipo === "cartao" ? true : cobrancaMensal,
                cartao_senha: tipo === "cartao" ? cartaoSenha.trim() || null : null,
                cartao_valor_retirada: tipo === "cartao" ? roundMoney(retiradaNum) : null,
                cartao_final_nis: tipo === "cartao" ? Number(finalNis) : null,
                cartao_quantidade_meses: tipo === "cartao" ? Number(qtdMeses) : null,
                numero_cheque: numeroCheque.trim() || null,
                observacoes: observacoes.trim() || null,
            };

            if (mode === "create") {
                await adicionarEmprestimo(payload);
                router.push("/loans");
            } else if (loan) {
                await atualizarEmprestimo(loan.id, payload);
                router.push(`/loans/${loan.id}`);
            }
        } catch {
            setError("Falha ao salvar empréstimo. Verifique os campos e tente novamente.");
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="page-shell page-shell-narrow">
            <header className="page-header">
                <div>
                    <button
                        type="button"
                        onClick={() => router.back()}
                        className="btn btn-ghost btn-sm"
                        style={{ paddingLeft: 0, marginBottom: "0.35rem" }}
                    >
                        <ArrowLeft size={15} /> Voltar
                    </button>
                    <div className="page-eyebrow">
                        {tipo === "cartao" ? <CreditCard size={13} /> : <Banknote size={13} />}
                        <span>{mode === "create" ? "Novo Contrato de Crédito" : "Editar Contrato"}</span>
                    </div>
                    <h1>{mode === "create" ? "Registrar Empréstimo" : loan?.cliente_nome || "Editar Empréstimo"}</h1>
                </div>

                {mode === "edit" && loan && (
                    <button
                        type="button"
                        onClick={() => setDeleteOpen(true)}
                        className="btn btn-danger-outline btn-sm"
                    >
                        <Trash2 size={15} /> Apagar Registro
                    </button>
                )}
            </header>

            {mode === "create" && (
                <div style={{ marginBottom: "1.25rem" }}>
                    <div className="tabs-bar">
                        <button
                            type="button"
                            onClick={() => setTipo("comum")}
                            className={`tab-btn ${tipo === "comum" ? "tab-btn-active" : ""}`}
                        >
                            <Banknote size={15} /> Empréstimo Comum
                        </button>
                        <button
                            type="button"
                            onClick={() => setTipo("cartao")}
                            className={`tab-btn ${tipo === "cartao" ? "tab-btn-active" : ""}`}
                        >
                            <CreditCard size={15} /> Cartão (Retirada NIS)
                        </button>
                    </div>
                </div>
            )}

            <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
                {error && (
                    <div
                        role="alert"
                        className="card-subtle"
                        style={{
                            background: "var(--danger-soft)",
                            borderColor: "var(--danger-border)",
                            color: "var(--danger)",
                            fontSize: "0.86rem",
                        }}
                    >
                        {error}
                    </div>
                )}

                {/* Bloco 1: Tomador */}
                <div className="card">
                    <h3 style={{ marginBottom: "0.85rem", fontSize: "0.95rem", color: "var(--text-secondary)" }}>
                        Dados do Tomador
                    </h3>
                    <div className="grid-2">
                        <div className="form-group">
                            <label htmlFor="loan-client" className="label">Nome do Cliente *</label>
                            <input
                                id="loan-client"
                                type="text"
                                required
                                placeholder="Nome completo"
                                value={clienteNome}
                                onChange={(e) => setClienteNome(e.target.value)}
                                className="input"
                            />
                        </div>
                        <div className="form-group">
                            <label htmlFor="loan-phone" className="label">Telefone / WhatsApp</label>
                            <input
                                id="loan-phone"
                                type="tel"
                                placeholder="(11) 99999-9999"
                                value={telefone}
                                onChange={(e) => setTelefone(formatPhoneBR(e.target.value))}
                                className="input mono"
                            />
                        </div>
                    </div>

                    <div className="grid-2">
                        <div className="form-group" style={{ marginBottom: 0 }}>
                            <label htmlFor="loan-cheque" className="label">Número do Cheque (Opcional)</label>
                            <input
                                id="loan-cheque"
                                type="text"
                                placeholder="Ex: 000482"
                                value={numeroCheque}
                                onChange={(e) => setNumeroCheque(e.target.value)}
                                className="input mono"
                            />
                        </div>
                        <div className="form-group" style={{ marginBottom: 0 }}>
                            <label htmlFor="loan-obs" className="label">Observações</label>
                            <input
                                id="loan-obs"
                                type="text"
                                placeholder="Garantia, combinação, referência..."
                                value={observacoes}
                                onChange={(e) => setObservacoes(e.target.value)}
                                className="input"
                            />
                        </div>
                    </div>
                </div>

                {/* Bloco 2: Condições Financeiras */}
                <div className="card">
                    <h3 style={{ marginBottom: "0.85rem", fontSize: "0.95rem", color: "var(--text-secondary)" }}>
                        {tipo === "cartao" ? "Configuração Cartão & NIS" : "Condições Financeiras"}
                    </h3>

                    <div className="grid-2">
                        <div className="form-group">
                            <label htmlFor="loan-val" className="label">Valor Emprestado (R$) *</label>
                            <input
                                id="loan-val"
                                type="text"
                                inputMode="decimal"
                                required
                                placeholder="2.000,00"
                                value={valorRaw}
                                onChange={(e) => setValorRaw(formatCurrencyInput(e.target.value))}
                                className="input mono"
                            />
                        </div>

                        <div className="form-group">
                            <label htmlFor="loan-start" className="label">Data de Início *</label>
                            <input
                                id="loan-start"
                                type="date"
                                required
                                value={dataInicio}
                                onChange={(e) => setDataInicio(e.target.value)}
                                className="input mono"
                            />
                        </div>
                    </div>

                    {tipo === "cartao" ? (
                        <div className="grid-2">
                            <div className="form-group">
                                <label htmlFor="loan-retirada" className="label">Valor Retirada Mensal (R$) *</label>
                                <input
                                    id="loan-retirada"
                                    type="text"
                                    inputMode="decimal"
                                    required
                                    placeholder="450,00"
                                    value={retiradaRaw}
                                    onChange={(e) => setRetiradaRaw(formatCurrencyInput(e.target.value))}
                                    className="input mono"
                                />
                            </div>
                            <div className="form-group">
                                <label htmlFor="loan-meses" className="label">Quantidade de Meses *</label>
                                <input
                                    id="loan-meses"
                                    type="number"
                                    min={1}
                                    max={60}
                                    required
                                    value={qtdMeses}
                                    onChange={(e) => setQtdMeses(Math.max(1, Number(e.target.value) || 1))}
                                    className="input mono"
                                />
                            </div>
                            <div className="form-group" style={{ marginBottom: 0 }}>
                                <label htmlFor="loan-nis" className="label">Dígito Final do NIS *</label>
                                <select
                                    id="loan-nis"
                                    value={finalNis}
                                    onChange={(e) => setFinalNis(Number(e.target.value))}
                                    className="select mono"
                                >
                                    {[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((n) => (
                                        <option key={n} value={n}>
                                            NIS Final {n} (Dia {nisCalendar[n] ?? 20})
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <div className="form-group" style={{ marginBottom: 0 }}>
                                <label htmlFor="loan-senha" className="label">Senha do Cartão</label>
                                <input
                                    id="loan-senha"
                                    type="text"
                                    placeholder="Opcional"
                                    value={cartaoSenha}
                                    onChange={(e) => setCartaoSenha(e.target.value)}
                                    className="input mono"
                                />
                            </div>
                        </div>
                    ) : (
                        <>
                            <div className="grid-2">
                                <div className="form-group">
                                    <label htmlFor="loan-rate" className="label">Taxa de Juros (% ao mês) *</label>
                                    <input
                                        id="loan-rate"
                                        type="number"
                                        step="0.01"
                                        min="0"
                                        required
                                        value={taxaMensal}
                                        onChange={(e) => setTaxaMensal(e.target.value)}
                                        className="input mono"
                                    />
                                </div>
                                <div className="form-group">
                                    <label htmlFor="loan-end" className="label">Data de Vencimento *</label>
                                    <input
                                        id="loan-end"
                                        type="date"
                                        required
                                        value={dataFim}
                                        onChange={(e) => setDataFim(e.target.value)}
                                        className="input mono"
                                    />
                                </div>
                            </div>

                            <div
                                className="card-subtle"
                                style={{
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "space-between",
                                    gap: "1rem",
                                }}
                            >
                                <div>
                                    <div style={{ fontWeight: 600, fontSize: "0.9rem" }}>Cobrança de Juros Mensais (Modelo 2)</div>
                                    <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                                        Gera parcelas mensais de juros automaticamente; principal devolvido no vencimento final.
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    role="switch"
                                    aria-checked={cobrancaMensal}
                                    onClick={() => setCobrancaMensal((prev) => !prev)}
                                    className={`switch ${cobrancaMensal ? "switch-checked" : ""}`}
                                >
                                    <span className="switch-thumb" />
                                </button>
                            </div>
                        </>
                    )}
                </div>

                {/* Bloco 3: Resumo Previsto ao Vivo */}
                <div
                    className="hero-card"
                    style={{
                        borderColor: preview.isLoss ? "var(--danger-border)" : "var(--accent-border)",
                    }}
                >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "1rem" }}>
                        <span className="kpi-label" style={{ color: "var(--accent-hover)" }}>
                            Resumo Financeiro Previsto
                        </span>
                        <span className="badge badge-neutral mono">
                            <Calendar size={12} /> {preview.days} dias · Fim {formatDateBR(preview.dataFim)}
                        </span>
                    </div>

                    {preview.isLoss && (
                        <div
                            className="card-subtle"
                            style={{
                                marginBottom: "1rem",
                                background: "var(--danger-soft)",
                                borderColor: "var(--danger-border)",
                                color: "var(--danger)",
                                fontSize: "0.84rem",
                                display: "flex",
                                alignItems: "center",
                                gap: "0.5rem",
                            }}
                        >
                            <AlertTriangle size={16} />
                            <span>
                                Atenção: o total de retiradas ({formatBRL(preview.totalReceive)}) é menor que o valor emprestado ({formatBRL(principal)}). Este contrato gera prejuízo!
                            </span>
                        </div>
                    )}

                    <div className="grid-3">
                        <div>
                            <div className="kpi-label">Total a Receber</div>
                            <div className="mono" style={{ fontSize: "1.35rem", fontWeight: 800, marginTop: "0.2rem" }}>
                                {formatBRL(preview.totalReceive)}
                            </div>
                        </div>
                        <div>
                            <div className="kpi-label">Lucro Líquido</div>
                            <div
                                className={`mono ${preview.totalInterest < 0 ? "text-danger" : "text-success"}`}
                                style={{ fontSize: "1.35rem", fontWeight: 800, marginTop: "0.2rem" }}
                            >
                                {formatBRL(preview.totalInterest, { showSign: true })}
                            </div>
                        </div>
                        <div>
                            <div className="kpi-label">Taxa Mensal Real</div>
                            <div className="mono text-accent" style={{ fontSize: "1.35rem", fontWeight: 800, marginTop: "0.2rem" }}>
                                {preview.rateMonthly.toFixed(2).replace(".", ",")}% a.m.
                            </div>
                        </div>
                    </div>

                    {preview.installments.length > 0 && (
                        <div style={{ marginTop: "1rem", paddingTop: "0.85rem", borderTop: "1px solid var(--border-subtle)" }}>
                            <div style={{ fontSize: "0.74rem", fontWeight: 700, color: "var(--text-secondary)", marginBottom: "0.5rem" }}>
                                Cronograma ({preview.installments.length} parcela(s)):
                            </div>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
                                {preview.installments.map((inst) => (
                                    <span key={`${inst.numero}-${inst.data_vencimento}`} className="badge badge-neutral mono">
                                        #{inst.numero} {formatDateBR(inst.data_vencimento)} · {formatBRL(inst.valor_juros)}
                                    </span>
                                ))}
                            </div>
                        </div>
                    )}
                </div>

                <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.65rem" }}>
                    <button type="button" onClick={() => router.back()} className="btn btn-secondary" disabled={submitting}>
                        Cancelar
                    </button>
                    <button type="submit" className="btn btn-primary" disabled={submitting}>
                        <Save size={16} />
                        {submitting
                            ? "Salvando..."
                            : mode === "create"
                                ? "Registrar Empréstimo"
                                : "Salvar Alterações"}
                    </button>
                </div>
            </form>

            {mode === "edit" && loan && (
                <DeleteConfirmModal
                    isOpen={deleteOpen}
                    onClose={() => setDeleteOpen(false)}
                    itemName={loan.cliente_nome}
                    isDeleting={deleting}
                    onConfirm={async () => {
                        setDeleting(true);
                        try {
                            await deletarEmprestimo(loan.id);
                            router.replace("/loans");
                        } finally {
                            setDeleting(false);
                        }
                    }}
                />
            )}
        </div>
    );
}
