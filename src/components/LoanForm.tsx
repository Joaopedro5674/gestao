"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
    ArrowLeft,
    Banknote,
    CreditCard,
    Save,
    Trash2,
    AlertTriangle,
    Calendar,
    Zap,
    ShieldAlert,
    Info,
} from "lucide-react";
import { useApp } from "@/context/AppContext";
import DeleteConfirmModal from "./DeleteConfirmModal";
import type { Emprestimo } from "@/types";
import {
    addDaysYmd,
    formatDateBR,
    getTodayBRT,
    isValidYmd,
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
    calcularTirMensalCartao,
    gerarCronogramaParcelas,
    getNisPayDay,
} from "@/utils/loanEngine";

export interface LoanFormPrefill {
    clienteNome?: string;
    valor?: string;
    taxa?: string;
    dataInicio?: string;
    dataFim?: string;
    cobrancaMensal?: boolean;
    jurosAntecipados?: boolean;
    retirada?: string;
    meses?: number;
    nis?: number;
    telefone?: string;
    numeroCheque?: string;
    observacoes?: string;
}

export type LoanModalityTab = "antecipado" | "mensal" | "cartao";

interface LoanFormProps {
    mode: "create" | "edit";
    initialType?: "comum" | "cartao";
    initialModality?: LoanModalityTab;
    loan?: Emprestimo;
    prefill?: LoanFormPrefill;
}

export default function LoanForm({
    mode,
    initialType = "comum",
    initialModality,
    loan,
    prefill,
}: LoanFormProps) {
    const router = useRouter();
    const {
        nisCalendar,
        emprestimosMeses,
        emprestimosAmortizacoes,
        adicionarEmprestimo,
        atualizarEmprestimo,
        deletarEmprestimo,
    } = useApp();

    const todayStr = getTodayBRT();

    const resolvedInitialModality: LoanModalityTab = loan
        ? loan.tipo === "cartao"
            ? "cartao"
            : loan.juros_antecipados
                ? "antecipado"
                : "mensal"
        : prefill?.jurosAntecipados
            ? "antecipado"
            : initialModality
                ? initialModality
                : initialType === "cartao"
                    ? "cartao"
                    : "mensal";

    const [modality, setModality] = useState<LoanModalityTab>(resolvedInitialModality);
    const tipo: "comum" | "cartao" = modality === "cartao" ? "cartao" : "comum";
    const jurosAntecipados = modality === "antecipado";

    const [clienteNome, setClienteNome] = useState(loan?.cliente_nome || prefill?.clienteNome || "");
    const [telefone, setTelefone] = useState(formatPhoneBR(loan?.telefone || prefill?.telefone || ""));
    const [valorRaw, setValorRaw] = useState(
        loan ? formatNumberToInput(loan.valor_emprestado) : prefill?.valor || ""
    );
    const [dataInicio, setDataInicio] = useState(
        loan?.data_inicio?.slice(0, 10) || (prefill?.dataInicio && isValidYmd(prefill.dataInicio) ? prefill.dataInicio : todayStr)
    );

    // Comum
    const [dataFim, setDataFim] = useState(
        loan?.data_fim?.slice(0, 10) ||
            (prefill?.dataFim && isValidYmd(prefill.dataFim) ? prefill.dataFim : addDaysYmd(todayStr, 30))
    );
    const [taxaMensal, setTaxaMensal] = useState(
        loan ? String(loan.juros_mensal) : prefill?.taxa || "2"
    );
    const [monthlyValueOverrideRaw, setMonthlyValueOverrideRaw] = useState<string | null>(null);
    const [cobrancaMensal, setCobrancaMensal] = useState(
        loan
            ? Boolean(loan.cobranca_mensal)
            : prefill
                ? Boolean(prefill.cobrancaMensal && !prefill.jurosAntecipados)
                : resolvedInitialModality === "mensal"
    );

    // Encargos de atraso (opcionais)
    const [multaAtrasoPct, setMultaAtrasoPct] = useState(
        loan?.multa_atraso_pct != null ? String(loan.multa_atraso_pct) : ""
    );
    const [jurosMoraDiaPct, setJurosMoraDiaPct] = useState(
        loan?.juros_mora_dia_pct != null ? String(loan.juros_mora_dia_pct) : ""
    );

    // Cartão / NIS
    const [cartaoSenha, setCartaoSenha] = useState(loan?.cartao_senha || "");
    const [retiradaRaw, setRetiradaRaw] = useState(
        loan?.cartao_valor_retirada
            ? formatNumberToInput(loan.cartao_valor_retirada)
            : prefill?.retirada || ""
    );
    const [finalNis, setFinalNis] = useState(loan?.cartao_final_nis ?? prefill?.nis ?? 1);
    const [qtdMesesRaw, setQtdMesesRaw] = useState(
        String(loan?.cartao_quantidade_meses ?? prefill?.meses ?? 6)
    );

    // Extras
    const [numeroCheque, setNumeroCheque] = useState(loan?.numero_cheque || prefill?.numeroCheque || "");
    const [observacoes, setObservacoes] = useState(loan?.observacoes || prefill?.observacoes || "");

    const [submitting, setSubmitting] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [deleteOpen, setDeleteOpen] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Verifica parcelas pagas e amortizações no modo edição
    const editLocks = useMemo(() => {
        if (mode !== "edit" || !loan) {
            return { paidCount: 0, totalParcels: 0, amortCount: 0, lockModality: false };
        }
        const parcels = emprestimosMeses.filter((m) => m.emprestimo_id === loan.id);
        const paidCount = parcels.filter((m) => m.pago).length;
        const amortCount = emprestimosAmortizacoes.filter((a) => a.emprestimo_id === loan.id).length;
        return {
            paidCount,
            totalParcels: parcels.length,
            amortCount,
            lockModality: paidCount > 0 || amortCount > 0,
        };
    }, [mode, loan, emprestimosMeses, emprestimosAmortizacoes]);

    const principal = parseCurrencyInput(valorRaw);
    const rateNum = Math.max(0, parseFloat(taxaMensal.replace(",", ".")) || 0);
    const retiradaNum = parseCurrencyInput(retiradaRaw);
    const qtdMeses = Math.max(1, Math.min(60, Math.floor(Number(qtdMesesRaw) || 0)));
    const multaNum = Math.max(0, parseFloat(multaAtrasoPct.replace(",", ".")) || 0);
    const moraNum = Math.max(0, parseFloat(jurosMoraDiaPct.replace(",", ".")) || 0);

    const preview = useMemo(() => {
        if (tipo === "cartao") {
            const fin = calcularFinanceiroCartao(principal, retiradaNum, qtdMeses);
            const cron = calcularCronogramaCartao(dataInicio, finalNis, qtdMeses, retiradaNum, nisCalendar);
            const tirMensal = calcularTirMensalCartao(principal, retiradaNum, qtdMeses);
            return {
                isCartao: true,
                isAntecipado: false,
                days: cron.dias,
                dataFim: cron.dataFim,
                totalInterest: fin.profit,
                totalReceive: fin.total,
                valorLiquidoEntregue: principal,
                dailyRatePct: 0,
                monthlyInterest: retiradaNum,
                rateMonthly: fin.monthlyEquivalentRate,
                tirMensal,
                isLoss: fin.isLoss,
                isValidDates: cron.isValidDates,
                installments: cron.installments,
            };
        }

        const effectiveAntecipado = jurosAntecipados && !cobrancaMensal;
        const fin = calcularFinanceiroComum(principal, rateNum, dataInicio, dataFim, {
            jurosAntecipados: effectiveAntecipado,
        });
        const installments =
            cobrancaMensal && !effectiveAntecipado && fin.isValidDates
                ? gerarCronogramaParcelas({
                      tipo: "comum",
                      cobrancaMensal: true,
                      jurosAntecipados: false,
                      valorEmprestado: principal,
                      jurosMensal: rateNum,
                      dataInicio,
                      dataFim,
                      nisCalendar,
                  })
                : [];

        const installmentsSum =
            installments.length > 0
                ? roundMoney(installments.reduce((acc, inst) => acc + inst.valor_juros, 0))
                : fin.totalInterest;
        const totalInterest =
            cobrancaMensal && !effectiveAntecipado && installments.length > 0
                ? installmentsSum
                : fin.totalInterest;
        const totalReceive = effectiveAntecipado
            ? fin.totalReceive
            : roundMoney(principal + totalInterest);

        return {
            isCartao: false,
            isAntecipado: effectiveAntecipado,
            days: fin.days,
            dataFim,
            totalInterest,
            totalReceive,
            valorLiquidoEntregue: fin.valorLiquidoEntregue,
            dailyRatePct: fin.dailyRatePct,
            monthlyInterest: fin.monthlyInterest,
            rateMonthly: rateNum,
            tirMensal: rateNum,
            isLoss: effectiveAntecipado && totalInterest >= principal && principal > 0,
            isValidDates: fin.isValidDates,
            installments,
        };
    }, [tipo, principal, retiradaNum, qtdMeses, dataInicio, dataFim, finalNis, rateNum, cobrancaMensal, jurosAntecipados, nisCalendar]);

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
                    <Link href={`/loans/${loan.id}`} className="btn btn-primary btn-sm" style={{ marginTop: "0.5rem" }}>
                        Ver Detalhes do Contrato
                    </Link>
                </div>
            </div>
        );
    }

    const backHref = mode === "edit" && loan ? `/loans/${loan.id}` : "/loans";

    const handleSelectModality = (next: LoanModalityTab) => {
        if (editLocks.lockModality) return;
        setModality(next);
        if (next === "antecipado") {
            setCobrancaMensal(false);
        } else if (next === "mensal") {
            setCobrancaMensal(true);
        } else {
            setCobrancaMensal(true);
        }
    };

    const handleToggleMensal = () => {
        if (editLocks.lockModality) return;
        setCobrancaMensal((prev) => !prev);
    };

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
        if (!isValidYmd(dataInicio)) {
            setError("Informe uma data de início válida.");
            return;
        }

        if (tipo === "cartao") {
            if (retiradaNum <= 0) {
                setError("Informe o valor da retirada mensal.");
                return;
            }
            const parsedMeses = Math.floor(Number(qtdMesesRaw) || 0);
            if (parsedMeses < 1 || parsedMeses > 60) {
                setError("A quantidade de meses deve ficar entre 1 e 60.");
                return;
            }
            if (!preview.isValidDates) {
                setError("Verifique a data de início para calcular o cronograma NIS.");
                return;
            }
        } else {
            if (!preview.isValidDates) {
                setError("A data de vencimento deve ser posterior à data de início.");
                return;
            }
            if (preview.isAntecipado && preview.totalInterest >= principal) {
                setError("Com juros antecipados, os juros descontados na hora não podem igualar ou ultrapassar o valor emprestado.");
                return;
            }
        }

        setSubmitting(true);
        try {
            const effectiveAntecipado = tipo === "comum" && jurosAntecipados && !cobrancaMensal;
            const payload = {
                cliente_nome: clienteNome.trim(),
                telefone: telefone.trim() || null,
                valor_emprestado: roundMoney(principal),
                juros_mensal: Number(Math.max(0, preview.rateMonthly).toFixed(6)),
                dias_contratados: Math.max(1, preview.days),
                juros_total_contratado: roundMoney(Math.max(0, preview.totalInterest)),
                data_inicio: dataInicio,
                data_fim: preview.dataFim,
                status: (loan?.status || "ativo") as "ativo" | "pago",
                tipo,
                cobranca_mensal: tipo === "cartao" ? true : cobrancaMensal && !effectiveAntecipado,
                juros_antecipados: effectiveAntecipado,
                multa_atraso_pct: tipo === "comum" && multaNum > 0 ? roundMoney(multaNum) : null,
                juros_mora_dia_pct: tipo === "comum" && moraNum > 0 ? Number(moraNum.toFixed(4)) : null,
                cartao_senha: tipo === "cartao" ? cartaoSenha.trim() || null : null,
                cartao_valor_retirada: tipo === "cartao" ? roundMoney(retiradaNum) : null,
                cartao_final_nis: tipo === "cartao" ? Number(finalNis) : null,
                cartao_quantidade_meses: tipo === "cartao" ? qtdMeses : null,
                numero_cheque: tipo === "comum" ? numeroCheque.trim() || null : null,
                observacoes: observacoes.trim() || null,
            };

            if (mode === "create") {
                const newId = await adicionarEmprestimo(payload);
                router.push(newId ? `/loans/${newId}` : "/loans");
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
                    <Link
                        href={backHref}
                        className="btn btn-ghost btn-sm"
                        style={{ paddingLeft: 0, marginBottom: "0.35rem" }}
                    >
                        <ArrowLeft size={15} /> Voltar
                    </Link>
                    <div className="page-eyebrow">
                        {modality === "cartao" ? (
                            <CreditCard size={13} />
                        ) : modality === "antecipado" ? (
                            <Zap size={13} />
                        ) : (
                            <Banknote size={13} />
                        )}
                        <span>
                            {mode === "create"
                                ? modality === "cartao"
                                    ? "Novo Cartão (Retirada NIS)"
                                    : modality === "antecipado"
                                        ? "Novo Empréstimo · Juros Antecipados"
                                        : "Novo Empréstimo · Juros Mensais"
                                : "Editar Contrato"}
                        </span>
                    </div>
                    <h1>
                        {mode === "create"
                            ? modality === "cartao"
                                ? "Registrar Cartão (NIS)"
                                : modality === "antecipado"
                                    ? "Empréstimo com Juros Antecipados"
                                    : "Empréstimo com Juros Mensais"
                            : loan?.cliente_nome || "Editar Contrato"}
                    </h1>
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
                    <div className="tabs-bar" style={{ width: "100%" }}>
                        <button
                            type="button"
                            onClick={() => handleSelectModality("antecipado")}
                            className={`tab-btn ${modality === "antecipado" ? "tab-btn-active" : ""}`}
                            style={{ flex: 1, justifyContent: "center" }}
                        >
                            <Zap size={15} /> Juros Antecipados
                        </button>
                        <button
                            type="button"
                            onClick={() => handleSelectModality("mensal")}
                            className={`tab-btn ${modality === "mensal" ? "tab-btn-active" : ""}`}
                            style={{ flex: 1, justifyContent: "center" }}
                        >
                            <Banknote size={15} /> Juros Mensais
                        </button>
                        <button
                            type="button"
                            onClick={() => handleSelectModality("cartao")}
                            className={`tab-btn ${modality === "cartao" ? "tab-btn-active" : ""}`}
                            style={{ flex: 1, justifyContent: "center" }}
                        >
                            <CreditCard size={15} /> Cartão (NIS)
                        </button>
                    </div>
                    <p style={{ fontSize: "0.78rem", color: "var(--text-muted)", marginTop: "0.45rem" }}>
                        {modality === "antecipado"
                            ? "Você já desconta os juros na hora da entrega; no vencimento o cliente devolve o valor contratado."
                            : modality === "mensal"
                                ? "O cliente paga os juros todo mês (ou no vencimento final) sobre o saldo devedor, com suporte a abatimentos."
                                : "Retiradas mensais fixas diretamente pelo cartão conforme o calendário oficial do dígito final do NIS."}
                    </p>
                </div>
            )}

            {mode === "edit" && editLocks.lockModality && (
                <div
                    className="card-subtle"
                    style={{
                        marginBottom: "1.25rem",
                        background: "var(--warning-soft)",
                        borderColor: "var(--warning-border)",
                        color: "var(--warning)",
                        fontSize: "0.84rem",
                        display: "flex",
                        alignItems: "flex-start",
                        gap: "0.6rem",
                    }}
                >
                    <Info size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                    <div>
                        <strong>Contrato com movimentações registradas:</strong>{" "}
                        {editLocks.paidCount > 0 && `${editLocks.paidCount} parcela(s) já paga(s)`}
                        {editLocks.paidCount > 0 && editLocks.amortCount > 0 && " e "}
                        {editLocks.amortCount > 0 && `${editLocks.amortCount} abatimento(s) de saldo`}.
                        A modalidade (Juros Mensais / Antecipados) fica bloqueada para proteger o histórico; se alterar valor ou datas, apenas as parcelas pendentes serão recalculadas.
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

                    {tipo === "cartao" ? (
                        <div className="form-group" style={{ marginBottom: 0 }}>
                            <label htmlFor="loan-obs" className="label">Observações</label>
                            <input
                                id="loan-obs"
                                type="text"
                                placeholder="Banco do cartão, combinação, referência..."
                                value={observacoes}
                                onChange={(e) => setObservacoes(e.target.value)}
                                className="input"
                            />
                        </div>
                    ) : (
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
                    )}
                </div>

                {/* Bloco 2: Condições Financeiras */}
                <div className="card">
                    <h3 style={{ marginBottom: "0.85rem", fontSize: "0.95rem", color: "var(--text-secondary)" }}>
                        {tipo === "cartao" ? "Configuração Cartão & NIS" : "Condições Financeiras"}
                    </h3>

                    <div className="grid-2">
                        <div className="form-group">
                            <label htmlFor="loan-val" className="label">
                                {preview.isAntecipado ? "Valor Contratado / Face (R$) *" : "Valor Emprestado (R$) *"}
                            </label>
                            <input
                                id="loan-val"
                                type="text"
                                inputMode="decimal"
                                required
                                placeholder="10.000,00"
                                value={valorRaw}
                                onChange={(e) => {
                                    setValorRaw(formatCurrencyInput(e.target.value));
                                    setMonthlyValueOverrideRaw(null);
                                }}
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
                                <label htmlFor="loan-meses" className="label">Quantidade de Meses (1 a 60) *</label>
                                <input
                                    id="loan-meses"
                                    type="number"
                                    min={1}
                                    max={60}
                                    required
                                    value={qtdMesesRaw}
                                    onChange={(e) => setQtdMesesRaw(e.target.value)}
                                    onBlur={() => setQtdMesesRaw(String(Math.max(1, Math.min(60, Math.floor(Number(qtdMesesRaw) || 1)))))}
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
                                            NIS Final {n} (Dia {getNisPayDay(n, nisCalendar)})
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
                                    <label htmlFor="loan-rate" className="label">Taxa de Juros (% ao mês, pró-rata dia) *</label>
                                    <input
                                        id="loan-rate"
                                        type="number"
                                        step="any"
                                        min="0"
                                        required
                                        value={taxaMensal}
                                        onChange={(e) => {
                                            setTaxaMensal(e.target.value);
                                            setMonthlyValueOverrideRaw(null);
                                        }}
                                        className="input mono"
                                    />
                                    <div style={{ fontSize: "0.73rem", color: "var(--text-muted)", marginTop: "0.25rem" }}>
                                        Taxa diária (base 30d):{" "}
                                        <span className="mono text-secondary">
                                            {preview.dailyRatePct.toFixed(4).replace(".", ",")}% / dia
                                        </span>
                                    </div>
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

                            {modality === "mensal" && (
                                <div className="form-group" style={{ marginTop: "-0.35rem" }}>
                                    <label htmlFor="loan-monthly-brl" className="label">
                                        Ou informar Juros Fixo por Mês (R$) — calcula a taxa exata automaticamente
                                    </label>
                                    <input
                                        id="loan-monthly-brl"
                                        type="text"
                                        inputMode="decimal"
                                        placeholder="Ex: 1.000,00"
                                        value={
                                            monthlyValueOverrideRaw !== null
                                                ? monthlyValueOverrideRaw
                                                : preview.monthlyInterest > 0
                                                    ? formatNumberToInput(preview.monthlyInterest)
                                                    : ""
                                        }
                                        onChange={(e) => {
                                            const formatted = formatCurrencyInput(e.target.value);
                                            setMonthlyValueOverrideRaw(formatted);
                                            const valBrl = parseCurrencyInput(formatted);
                                            if (principal > 0 && valBrl >= 0) {
                                                const exactPct = Number(((valBrl / principal) * 100).toFixed(6));
                                                setTaxaMensal(String(exactPct));
                                            }
                                        }}
                                        className="input mono"
                                    />
                                </div>
                            )}

                            {/* Informação clara da modalidade selecionada */}
                            {modality === "antecipado" ? (
                                <div
                                    className="card-subtle"
                                    style={{
                                        borderColor: "var(--warning-border)",
                                        background: "var(--warning-soft)",
                                        display: "flex",
                                        alignItems: "flex-start",
                                        gap: "0.6rem",
                                    }}
                                >
                                    <Zap size={16} style={{ color: "var(--warning)", flexShrink: 0, marginTop: 2 }} />
                                    <div style={{ fontSize: "0.8rem", color: "var(--text-secondary)" }}>
                                        <strong style={{ color: "var(--text-primary)" }}>Juros Descontados na Hora:</strong> os juros dos{" "}
                                        <span className="mono">{preview.days}</span> dias já são retidos hoje na entrega; no vencimento o cliente devolve apenas o valor contratado.
                                    </div>
                                </div>
                            ) : (
                                <div
                                    className="card-subtle"
                                    style={{
                                        display: "flex",
                                        alignItems: "center",
                                        justifyContent: "space-between",
                                        gap: "1rem",
                                        borderColor: cobrancaMensal ? "var(--accent-border)" : "var(--border-subtle)",
                                        opacity: editLocks.lockModality ? 0.65 : 1,
                                    }}
                                >
                                    <div>
                                        <div style={{ fontWeight: 600, fontSize: "0.9rem" }}>Gerar Parcelas Mensais de Juros</div>
                                        <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)", marginTop: "0.15rem" }}>
                                            Ativado: cliente paga os juros todo mês e devolve o capital no final. Desativado: paga capital + juros juntos no vencimento.
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        role="switch"
                                        aria-checked={cobrancaMensal}
                                        disabled={editLocks.lockModality}
                                        onClick={handleToggleMensal}
                                        className={`switch ${cobrancaMensal ? "switch-checked" : ""}`}
                                    >
                                        <span className="switch-thumb" />
                                    </button>
                                </div>
                            )}
                        </>
                    )}

                    {/* Encargos opcionais de atraso (somente para Empréstimos Comuns — Cartão NIS não usa multa/mora) */}
                    {tipo === "comum" && (
                        <div style={{ marginTop: "1rem", paddingTop: "0.9rem", borderTop: "1px solid var(--border-subtle)" }}>
                            <div style={{ fontSize: "0.76rem", fontWeight: 700, color: "var(--text-secondary)", marginBottom: "0.6rem", display: "flex", alignItems: "center", gap: "0.35rem" }}>
                                <ShieldAlert size={13} /> Encargos por Atraso (Opcional — calculado automaticamente se atrasar)
                            </div>
                            <div className="grid-2">
                                <div className="form-group" style={{ marginBottom: 0 }}>
                                    <label htmlFor="loan-multa" className="label">Multa Fixa por Atraso (%)</label>
                                    <input
                                        id="loan-multa"
                                        type="number"
                                        step="0.1"
                                        min="0"
                                        placeholder="Ex: 2"
                                        value={multaAtrasoPct}
                                        onChange={(e) => setMultaAtrasoPct(e.target.value)}
                                        className="input mono"
                                    />
                                </div>
                                <div className="form-group" style={{ marginBottom: 0 }}>
                                    <label htmlFor="loan-mora" className="label">Juros de Mora (% ao dia)</label>
                                    <input
                                        id="loan-mora"
                                        type="number"
                                        step="0.01"
                                        min="0"
                                        placeholder="Ex: 0.33"
                                        value={jurosMoraDiaPct}
                                        onChange={(e) => setJurosMoraDiaPct(e.target.value)}
                                        className="input mono"
                                    />
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                {/* Bloco 3: Resumo Previsto ao Vivo */}
                <div
                    className="hero-card"
                    style={{
                        borderColor: preview.isLoss ? "var(--danger-border)" : "var(--accent-border)",
                    }}
                >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "1rem", flexWrap: "wrap", gap: "0.5rem" }}>
                        <span className="kpi-label" style={{ color: "var(--accent-hover)" }}>
                            Resumo Financeiro Previsto
                        </span>
                        <span className="badge badge-neutral mono">
                            <Calendar size={12} /> {preview.days} dias · Fim {preview.dataFim ? formatDateBR(preview.dataFim) : "—"}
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
                                {preview.isCartao
                                    ? `Atenção: o total de retiradas (${formatBRL(preview.totalReceive)}) é menor que o valor emprestado (${formatBRL(principal)}). Este contrato gera prejuízo!`
                                    : `Atenção: os juros retidos (${formatBRL(preview.totalInterest)}) igualam ou superam o capital contratado (${formatBRL(principal)}).`}
                            </span>
                        </div>
                    )}

                    {preview.isAntecipado ? (
                        <div className="grid-3">
                            <div>
                                <div className="kpi-label">Entregue Líquido Hoje</div>
                                <div className="mono text-info" style={{ fontSize: "1.3rem", fontWeight: 800, marginTop: "0.2rem" }}>
                                    {formatBRL(preview.valorLiquidoEntregue)}
                                </div>
                                <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginTop: "0.15rem" }}>
                                    Sai do seu caixa hoje
                                </div>
                            </div>
                            <div>
                                <div className="kpi-label">Juros Retidos na Hora</div>
                                <div className="mono text-success" style={{ fontSize: "1.3rem", fontWeight: 800, marginTop: "0.2rem" }}>
                                    {formatBRL(preview.totalInterest, { showSign: true })}
                                </div>
                                <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginTop: "0.15rem" }}>
                                    Lucro garantido em {formatDateBR(dataInicio)}
                                </div>
                            </div>
                            <div>
                                <div className="kpi-label">Devolver no Vencimento</div>
                                <div className="mono" style={{ fontSize: "1.3rem", fontWeight: 800, marginTop: "0.2rem" }}>
                                    {formatBRL(preview.totalReceive)}
                                </div>
                                <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginTop: "0.15rem" }}>
                                    Capital integral em {formatDateBR(dataFim)}
                                </div>
                            </div>
                        </div>
                    ) : (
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
                                <div className="kpi-label">{preview.isCartao ? "TIR Real (Efetiva)" : "Taxa Mensal"}</div>
                                <div className="mono text-accent" style={{ fontSize: "1.35rem", fontWeight: 800, marginTop: "0.2rem" }}>
                                    {(preview.isCartao ? preview.tirMensal : preview.rateMonthly).toFixed(2).replace(".", ",")}% a.m.
                                </div>
                                {preview.isCartao && (
                                    <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginTop: "0.15rem" }}>
                                        Margem linear: {preview.rateMonthly.toFixed(2).replace(".", ",")}% a.m.
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {preview.installments.length > 0 && (
                        <div style={{ marginTop: "1rem", paddingTop: "0.85rem", borderTop: "1px solid var(--border-subtle)" }}>
                            <div style={{ fontSize: "0.74rem", fontWeight: 700, color: "var(--text-secondary)", marginBottom: "0.5rem" }}>
                                Cronograma ({preview.installments.length} parcela(s) — sem duplicidade mensal):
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
                    <Link href={backHref} className="btn btn-secondary">
                        Cancelar
                    </Link>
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
