"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
    ArrowLeft,
    Banknote,
    Edit3,
    Trash2,
    CheckCircle2,
    RotateCcw,
    Phone,
    ExternalLink,
    Eye,
    EyeOff,
    CreditCard,
    FileCheck,
    ArrowDownCircle,
    RefreshCw,
    Zap,
    ShieldAlert,
    MessageCircle,
    Calendar,
} from "lucide-react";
import { useApp } from "@/context/AppContext";
import ConfirmationModal from "@/components/ConfirmationModal";
import DeleteConfirmModal from "@/components/DeleteConfirmModal";
import Modal from "@/components/ui/Modal";
import {
    addDaysYmd,
    formatDateBR,
    formatLocalDateISO,
    formatMonthYearBR,
    getTodayBRT,
} from "@/utils/dateBrt";
import {
    formatBRL,
    formatCurrencyInput,
    formatNumberToInput,
    getWhatsAppUrl,
    parseCurrencyInput,
    roundMoney,
} from "@/utils/formatters";
import {
    calcularEncargosEmprestimo,
    calcularFinanceiroComum,
    calcularTirMensalCartao,
    calcularVencimentoParcela,
    getLoanStatusSummary,
    getNisPayDay,
} from "@/utils/loanEngine";
import type { EmprestimoAmortizacao, EmprestimoMes } from "@/types";

export default function LoanDetailPage() {
    const params = useParams();
    const router = useRouter();
    const id = String(params?.id || "");

    const {
        emprestimos,
        emprestimosMeses,
        emprestimosAmortizacoes,
        nisCalendar,
        loading,
        hideValues,
        marcarEmprestimoPago,
        desfazerPagamentoEmprestimo,
        deletarEmprestimo,
        pagarParcelaJuros,
        desfazerParcelaJuros,
        adicionarAmortizacao,
        estornarAmortizacao,
        renovarEmprestimo,
    } = useApp();

    const todayStr = getTodayBRT();
    const [showPass, setShowPass] = useState(false);
    const [parcelTabOverride, setParcelTabOverride] = useState<"pendentes" | "pagas" | null>(null);

    // Modais existentes + data de pagamento customizada
    const [finishOpen, setFinishOpen] = useState(false);
    const [finishDate, setFinishDate] = useState(todayStr);
    const [finishing, setFinishing] = useState(false);
    const [reopenOpen, setReopenOpen] = useState(false);
    const [deleteOpen, setDeleteOpen] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [payingParcelId, setPayingParcelId] = useState<string | null>(null);
    const [payParcelModal, setPayParcelModal] = useState<(EmprestimoMes & { dueDateStr: string; numero: number }) | null>(null);
    const [payParcelDate, setPayParcelDate] = useState(todayStr);
    const [undoParcelTarget, setUndoParcelTarget] = useState<EmprestimoMes | null>(null);
    const [suggestFinishOpen, setSuggestFinishOpen] = useState(false);

    // Modal de Abatimento / Amortização Parcial
    const [amortOpen, setAmortOpen] = useState(false);
    const [amortValorRaw, setAmortValorRaw] = useState("");
    const [amortData, setAmortData] = useState(todayStr);
    const [amortObs, setAmortObs] = useState("");
    const [amortSubmitting, setAmortSubmitting] = useState(false);
    const [amortError, setAmortError] = useState<string | null>(null);
    const [undoAmortTarget, setUndoAmortTarget] = useState<EmprestimoAmortizacao | null>(null);

    // Modal de Renovação / Rolagem
    const [renewOpen, setRenewOpen] = useState(false);
    const [renewValorRaw, setRenewValorRaw] = useState("");
    const [renewTaxa, setRenewTaxa] = useState("");
    const [renewInicio, setRenewInicio] = useState(todayStr);
    const [renewFim, setRenewFim] = useState(addDaysYmd(todayStr, 30));
    const [renewMensal, setRenewMensal] = useState(false);
    const [renewAntecipado, setRenewAntecipado] = useState(false);
    const [renewSubmitting, setRenewSubmitting] = useState(false);
    const [renewError, setRenewError] = useState<string | null>(null);

    const emp = emprestimos.find((e) => e.id === id);

    const summary = useMemo(() => {
        if (!emp) return null;
        return getLoanStatusSummary(
            emp,
            emprestimosMeses,
            nisCalendar,
            todayStr,
            emprestimosAmortizacoes
        );
    }, [emp, emprestimosMeses, emprestimosAmortizacoes, nisCalendar, todayStr]);

    const parcelas = useMemo(() => {
        if (!emp) return [];
        const sorted = emprestimosMeses
            .filter((m) => m.emprestimo_id === emp.id)
            .map((m) => {
                const dueObj = calcularVencimentoParcela(emp, m.mes_referencia, nisCalendar, m.data_vencimento);
                const dueDateStr = formatLocalDateISO(dueObj);
                const isOverdue = !m.pago && dueDateStr < todayStr;
                const isToday = !m.pago && dueDateStr === todayStr;
                const encargos = isOverdue
                    ? calcularEncargosEmprestimo(
                          Number(m.valor_juros),
                          dueDateStr,
                          todayStr,
                          emp.multa_atraso_pct ?? 0,
                          emp.juros_mora_dia_pct ?? 0
                      )
                    : null;
                return { ...m, dueDateStr, isOverdue, isToday, encargos };
            })
            .sort((a, b) => a.dueDateStr.localeCompare(b.dueDateStr));

        return sorted.map((p, idx) => ({ ...p, numero: idx + 1 }));
    }, [emp, emprestimosMeses, nisCalendar, todayStr]);

    const amortizacoes = useMemo(() => {
        if (!emp) return [];
        return emprestimosAmortizacoes
            .filter((a) => a.emprestimo_id === emp.id)
            .sort((a, b) => b.data_amortizacao.localeCompare(a.data_amortizacao));
    }, [emp, emprestimosAmortizacoes]);

    // Preview ao vivo do impacto do abatimento no modal
    const amortPreview = useMemo(() => {
        if (!emp || !summary) return null;
        const val = parseCurrencyInput(amortValorRaw);
        if (val <= 0) return null;
        const novoPrincipal = roundMoney(Math.max(0, summary.principalRestante - val));
        const rate = Number(emp.juros_mensal || 0);
        const jurosMensalAtual = roundMoney((summary.principalRestante * rate) / 100);
        const jurosMensalNovo = roundMoney((novoPrincipal * rate) / 100);
        const economiaMensal = roundMoney(Math.max(0, jurosMensalAtual - jurosMensalNovo));

        let jurosTotalNovo: number | null = null;
        if (!emp.cobranca_mensal && !emp.juros_antecipados && emp.tipo === "comum") {
            const simAmorts: EmprestimoAmortizacao[] = [
                ...amortizacoes,
                {
                    id: "preview",
                    user_id: emp.user_id || "",
                    emprestimo_id: emp.id,
                    valor_amortizado: val,
                    data_amortizacao: amortData || todayStr,
                },
            ];
            jurosTotalNovo = calcularFinanceiroComum(
                Number(emp.valor_emprestado),
                rate,
                emp.data_inicio,
                emp.data_fim,
                { amortizacoes: simAmorts }
            ).totalInterest;
        }

        return {
            val,
            novoPrincipal,
            jurosMensalAtual,
            jurosMensalNovo,
            economiaMensal,
            jurosTotalNovo,
            exceeds: val > summary.principalRestante + 0.01,
        };
    }, [emp, summary, amortValorRaw, amortData, amortizacoes, todayStr]);

    // Preview da renovação
    const renewPreview = useMemo(() => {
        const val = parseCurrencyInput(renewValorRaw);
        const rate = Math.max(0, parseFloat(renewTaxa.replace(",", ".")) || 0);
        return calcularFinanceiroComum(val, rate, renewInicio, renewFim, {
            jurosAntecipados: renewAntecipado && !renewMensal,
        });
    }, [renewValorRaw, renewTaxa, renewInicio, renewFim, renewMensal, renewAntecipado]);

    if (loading) {
        return (
            <div className="page-shell">
                <div className="skeleton" style={{ height: 48, width: 260, marginBottom: 20 }} />
                <div className="skeleton" style={{ height: 220 }} />
            </div>
        );
    }

    if (!emp || !summary) {
        return (
            <div className="page-shell page-shell-narrow">
                <div className="empty-state">
                    <div className="empty-state-icon">
                        <Banknote size={22} />
                    </div>
                    <div style={{ fontWeight: 700 }}>Empréstimo não encontrado</div>
                    <Link href="/loans" className="btn btn-primary btn-sm" style={{ marginTop: "0.5rem" }}>
                        <ArrowLeft size={15} /> Voltar para Empréstimos
                    </Link>
                </div>
            </div>
        );
    }

    const isCartao = emp.tipo === "cartao";
    const isAntecipado = Boolean(!isCartao && emp.juros_antecipados);
    const pendingParcels = parcelas.filter((p) => !p.pago);
    const paidParcels = parcelas.filter((p) => p.pago);
    const parcelTab: "pendentes" | "pagas" = parcelTabOverride ?? (summary.isPaid ? "pagas" : "pendentes");

    const contractEncargos =
        summary.isOverdue && !isCartao && (Number(emp.multa_atraso_pct) > 0 || Number(emp.juros_mora_dia_pct) > 0)
            ? calcularEncargosEmprestimo(
                  summary.remainingAmount,
                  summary.nextDueDateStr || emp.data_fim.slice(0, 10),
                  todayStr,
                  emp.multa_atraso_pct ?? 0,
                  emp.juros_mora_dia_pct ?? 0
              )
            : null;

    const tirCartao = isCartao
        ? calcularTirMensalCartao(
              Number(emp.valor_emprestado),
              Number(emp.cartao_valor_retirada || 0),
              Number(emp.cartao_quantidade_meses || 1)
          )
        : 0;

    const whatsappUrl = getWhatsAppUrl(
        emp.telefone,
        summary.isPaid
            ? `Olá ${emp.cliente_nome}! Confirmamos a quitação integral do seu contrato de ${formatBRL(Number(emp.valor_emprestado))}. Obrigado pela confiança!`
            : summary.isOverdue
                ? `Olá ${emp.cliente_nome}, tudo bem? Passando para lembrar do vencimento de ${formatDateBR(summary.nextDueDateStr || emp.data_fim)} — saldo pendente de ${formatBRL(contractEncargos ? contractEncargos.totalAtualizado : summary.remainingAmount)}.`
                : `Olá ${emp.cliente_nome}, tudo bem? Referente ao nosso contrato com vencimento em ${formatDateBR(summary.nextDueDateStr || emp.data_fim)}.`
    );

    const openRenewModal = () => {
        setRenewValorRaw(formatNumberToInput(summary.principalRestante > 0 ? summary.principalRestante : Number(emp.valor_emprestado)));
        setRenewTaxa(String(emp.juros_mensal));
        setRenewInicio(todayStr);
        setRenewFim(addDaysYmd(todayStr, Math.max(1, Number(emp.dias_contratados) || 30)));
        setRenewMensal(Boolean(emp.cobranca_mensal));
        setRenewAntecipado(Boolean(emp.juros_antecipados));
        setRenewError(null);
        setRenewOpen(true);
    };

    const handleConfirmPayParcel = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!payParcelModal || summary.isPaid) return;
        const parcelId = payParcelModal.id;
        setPayingParcelId(parcelId);
        try {
            await pagarParcelaJuros(parcelId, payParcelDate);
            setPayParcelModal(null);
            if (isCartao && pendingParcels.length === 1 && !summary.isPaid) {
                setSuggestFinishOpen(true);
            }
        } finally {
            setPayingParcelId(null);
        }
    };

    const handleConfirmFinish = async (e: React.FormEvent) => {
        e.preventDefault();
        setFinishing(true);
        try {
            await marcarEmprestimoPago(emp.id, finishDate);
            setFinishOpen(false);
        } finally {
            setFinishing(false);
        }
    };

    const handleSubmitAmortizacao = async (e: React.FormEvent) => {
        e.preventDefault();
        setAmortError(null);
        const val = parseCurrencyInput(amortValorRaw);
        if (val <= 0) {
            setAmortError("Informe um valor de abatimento maior que zero.");
            return;
        }
        if (val > summary.principalRestante + 0.01) {
            setAmortError(
                `O valor não pode superar o saldo devedor principal (${formatBRL(summary.principalRestante)}). Para quitar tudo, use o botão Quitar Contrato.`
            );
            return;
        }
        setAmortSubmitting(true);
        try {
            await adicionarAmortizacao(emp.id, val, amortData, amortObs.trim() || undefined);
            setAmortOpen(false);
            setAmortValorRaw("");
            setAmortObs("");
        } catch {
            setAmortError("Falha ao registrar abatimento.");
        } finally {
            setAmortSubmitting(false);
        }
    };

    const handleSubmitRenew = async (e: React.FormEvent) => {
        e.preventDefault();
        setRenewError(null);
        const val = parseCurrencyInput(renewValorRaw);
        const rate = Math.max(0, parseFloat(renewTaxa.replace(",", ".")) || 0);
        if (val <= 0) {
            setRenewError("Informe o valor do novo contrato.");
            return;
        }
        if (!renewPreview.isValidDates) {
            setRenewError("A data de vencimento deve ser posterior à data de início.");
            return;
        }
        setRenewSubmitting(true);
        try {
            const newId = await renovarEmprestimo(emp.id, {
                cliente_nome: emp.cliente_nome,
                telefone: emp.telefone ?? null,
                valor_emprestado: roundMoney(val),
                juros_mensal: Number(Math.max(0, Number(rate) || 0).toFixed(6)),
                dias_contratados: Math.max(1, renewPreview.days),
                juros_total_contratado: roundMoney(Math.max(0, renewPreview.totalInterest)),
                data_inicio: renewInicio,
                data_fim: renewFim,
                status: "ativo",
                tipo: "comum",
                cobranca_mensal: renewMensal && !renewAntecipado,
                juros_antecipados: renewAntecipado && !renewMensal,
                multa_atraso_pct: emp.multa_atraso_pct ?? null,
                juros_mora_dia_pct: emp.juros_mora_dia_pct ?? null,
                numero_cheque: emp.numero_cheque ?? null,
                observacoes: emp.observacoes
                    ? `${emp.observacoes} · Renovado em ${formatDateBR(todayStr)}`
                    : `Renovação de contrato em ${formatDateBR(todayStr)}`,
            });
            setRenewOpen(false);
            if (newId) router.push(`/loans/${newId}`);
        } catch {
            setRenewError("Erro ao renovar contrato.");
        } finally {
            setRenewSubmitting(false);
        }
    };

    const progressPct =
        summary.totalContractAmount > 0
            ? Math.min(100, Math.round((summary.paidAmount / summary.totalContractAmount) * 100))
            : 0;

    return (
        <div className="page-shell">
            {/* Header com TODAS as ações */}
            <header className="page-header">
                <div>
                    <Link
                        href="/loans"
                        style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.35rem",
                            fontSize: "0.8rem",
                            color: "var(--text-secondary)",
                            marginBottom: "0.4rem",
                        }}
                    >
                        <ArrowLeft size={14} /> Voltar para Empréstimos
                    </Link>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
                        <h1>{emp.cliente_nome}</h1>
                        <span
                            className={`badge ${
                                summary.isPaid
                                    ? "badge-success"
                                    : summary.isOverdue
                                        ? "badge-danger"
                                        : "badge-accent"
                            }`}
                        >
                            {summary.isPaid
                                ? "Quitado"
                                : summary.isOverdue
                                    ? `Vencido há ${summary.daysOverdue}d`
                                    : "Em Dia"}
                        </span>
                        <span
                            className={`badge ${
                                isCartao ? "badge-violet" : isAntecipado ? "badge-warning" : "badge-neutral"
                            }`}
                        >
                            {isAntecipado && <Zap size={12} />}
                            {isCartao
                                ? `Cartão · NIS ${emp.cartao_final_nis}`
                                : isAntecipado
                                    ? "Juros Antecipados"
                                    : emp.cobranca_mensal
                                        ? "Juros Mensais"
                                        : "Pagamento Único"}
                        </span>
                    </div>
                    <p className="page-subtitle">
                        Taxa:{" "}
                        <span className="mono text-primary">
                            {Number(emp.juros_mensal).toFixed(2).replace(".", ",")}% a.m.
                        </span>
                        {isCartao && tirCartao > 0 && (
                            <>
                                {" · "}TIR efetiva:{" "}
                                <span className="mono text-accent">{tirCartao.toFixed(2).replace(".", ",")}% a.m.</span>
                            </>
                        )}
                        {" · "}
                        {emp.dias_contratados} dias contratados
                    </p>
                </div>

                <div className="header-actions">
                    {whatsappUrl && (
                        <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">
                            <Phone size={14} /> WhatsApp <ExternalLink size={12} />
                        </a>
                    )}
                    {!summary.isPaid ? (
                        <>
                            {!isCartao && summary.principalRestante > 0 && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setAmortValorRaw("");
                                        setAmortData(todayStr);
                                        setAmortObs("");
                                        setAmortError(null);
                                        setAmortOpen(true);
                                    }}
                                    className="btn btn-secondary btn-sm"
                                    style={{ borderColor: "var(--info-border)", color: "var(--info)" }}
                                >
                                    <ArrowDownCircle size={14} /> Abater Saldo
                                </button>
                            )}
                            {!isCartao && (
                                <button type="button" onClick={openRenewModal} className="btn btn-secondary btn-sm">
                                    <RefreshCw size={14} /> Renovar
                                </button>
                            )}
                            <Link href={`/loans/${emp.id}/edit`} className="btn btn-secondary btn-sm">
                                <Edit3 size={14} /> Editar
                            </Link>
                            <button
                                type="button"
                                onClick={() => {
                                    setFinishDate(todayStr);
                                    setFinishOpen(true);
                                }}
                                className="btn btn-success btn-sm"
                            >
                                <CheckCircle2 size={14} /> Quitar Contrato
                            </button>
                        </>
                    ) : (
                        <>
                            {!isCartao && (
                                <button type="button" onClick={openRenewModal} className="btn btn-secondary btn-sm">
                                    <RefreshCw size={14} /> Novo Contrato
                                </button>
                            )}
                            <button type="button" onClick={() => setReopenOpen(true)} className="btn btn-secondary btn-sm">
                                <RotateCcw size={14} /> Reabrir Contrato
                            </button>
                        </>
                    )}
                    <button type="button" onClick={() => setDeleteOpen(true)} className="btn btn-danger-outline btn-sm">
                        <Trash2 size={14} /> Apagar
                    </button>
                </div>
            </header>

            {/* Banner especial de Juros Antecipados */}
            {isAntecipado && (
                <div
                    className="card-subtle"
                    style={{
                        marginBottom: "1rem",
                        background: "var(--warning-soft)",
                        borderColor: "var(--warning-border)",
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "0.75rem",
                    }}
                >
                    <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                        <Zap size={18} style={{ color: "var(--warning)", flexShrink: 0 }} />
                        <div>
                            <div style={{ fontWeight: 700, fontSize: "0.9rem" }}>
                                Modalidade Juros Antecipados (Descontados na Origem)
                            </div>
                            <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                                Entregue líquido:{" "}
                                <strong className="mono text-primary">
                                    {formatBRL(summary.valorLiquidoEntregue, { hide: hideValues })}
                                </strong>{" "}
                                · Lucro retido em {formatDateBR(emp.data_inicio)}:{" "}
                                <strong className="mono text-success">
                                    {formatBRL(summary.profitAmount, { hide: hideValues, showSign: true })}
                                </strong>{" "}
                                · Cliente devolve o capital de{" "}
                                <strong className="mono text-primary">
                                    {formatBRL(Number(emp.valor_emprestado), { hide: hideValues })}
                                </strong>{" "}
                                no vencimento.
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Banner de Encargos de Atraso */}
            {contractEncargos && (contractEncargos.multa > 0 || contractEncargos.mora > 0) && (
                <div
                    className="card-subtle"
                    style={{
                        marginBottom: "1rem",
                        background: "var(--danger-soft)",
                        borderColor: "var(--danger-border)",
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "0.75rem",
                    }}
                >
                    <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                        <ShieldAlert size={18} style={{ color: "var(--danger)", flexShrink: 0 }} />
                        <div style={{ fontSize: "0.84rem" }}>
                            <strong style={{ color: "var(--danger)" }}>
                                Contrato em atraso ({contractEncargos.diasAtraso} dia(s)):
                            </strong>{" "}
                            Multa {formatBRL(contractEncargos.multa, { hide: hideValues })} + Mora{" "}
                            {formatBRL(contractEncargos.mora, { hide: hideValues })} → Total atualizado:{" "}
                            <strong className="mono text-danger">
                                {formatBRL(contractEncargos.totalAtualizado, { hide: hideValues })}
                            </strong>
                        </div>
                    </div>
                </div>
            )}

            {/* KPIs Financeiros Reais */}
            <section className="grid-kpi">
                <div className="kpi-card">
                    <span className="kpi-label">
                        {summary.totalAmortizado > 0 ? "Principal Atual / Inicial" : "Valor Contratado"}
                    </span>
                    <span className="kpi-value">
                        {formatBRL(
                            summary.totalAmortizado > 0 && !summary.isPaid
                                ? summary.principalRestante
                                : Number(emp.valor_emprestado),
                            { hide: hideValues }
                        )}
                    </span>
                    {summary.totalAmortizado > 0 && (
                        <span style={{ fontSize: "0.73rem", color: "var(--text-secondary)" }}>
                            Inicial: <span className="mono">{formatBRL(Number(emp.valor_emprestado), { hide: hideValues })}</span> · Abatido{" "}
                            <span className="mono text-info">-{formatBRL(summary.totalAmortizado, { hide: hideValues })}</span>
                        </span>
                    )}
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">{isAntecipado ? "Lucro Retido na Hora" : "Lucro Contratado"}</span>
                    <span className={`kpi-value ${summary.profitAmount < 0 ? "text-danger" : "text-success"}`}>
                        {formatBRL(summary.profitAmount, { hide: hideValues, showSign: true })}
                    </span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Já Recebido</span>
                    <span className="kpi-value text-info">{formatBRL(summary.paidAmount, { hide: hideValues })}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Saldo Restante</span>
                    <span className="kpi-value text-warning">{formatBRL(summary.remainingAmount, { hide: hideValues })}</span>
                    {!summary.isPaid && !isCartao && summary.jurosPendentes > 0 && (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.15rem 0.45rem", fontSize: "0.72rem", color: "var(--text-secondary)" }}>
                            <span style={{ whiteSpace: "nowrap" }}>Principal {formatBRL(summary.principalRestante, { hide: hideValues })}</span>
                            <span style={{ whiteSpace: "nowrap" }}>+ Juros {formatBRL(summary.jurosPendentes, { hide: hideValues })}</span>
                        </div>
                    )}
                </div>
            </section>

            {/* Barra de Progresso + Timeline */}
            <section className="card" style={{ marginBottom: "1.25rem", display: "flex", flexDirection: "column", gap: "1rem" }}>
                <div>
                    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "baseline", gap: "0.25rem 0.75rem", fontSize: "0.82rem", marginBottom: "0.45rem" }}>
                        <span className="text-secondary">
                            Progresso:{" "}
                            <span className="mono" style={{ whiteSpace: "nowrap" }}>
                                {formatBRL(summary.paidAmount, { hide: hideValues })} / {formatBRL(summary.totalContractAmount, { hide: hideValues })}
                            </span>
                        </span>
                        <span className="mono text-primary" style={{ fontWeight: 700 }}>
                            {progressPct}%
                        </span>
                    </div>
                    <div className="progress-bar" style={{ height: 8 }}>
                        <div className="progress-fill" style={{ width: `${progressPct}%` }} />
                    </div>
                </div>

                {/* Timeline horizontal limpa */}
                <div
                    style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                        gap: "0.75rem",
                    }}
                >
                    <div className="card-subtle">
                        <div className="kpi-label">Início</div>
                        <div className="mono" style={{ fontWeight: 700, marginTop: "0.2rem" }}>
                            {formatDateBR(emp.data_inicio)}
                        </div>
                    </div>
                    <div className="card-subtle">
                        <div className="kpi-label">Vencimento Final</div>
                        <div
                            className={`mono ${!summary.isPaid && emp.data_fim && emp.data_fim.slice(0, 10) < todayStr ? "text-danger" : "text-primary"}`}
                            style={{ fontWeight: 700, marginTop: "0.2rem" }}
                        >
                            {formatDateBR(emp.data_fim)}
                        </div>
                    </div>
                    {emp.data_pagamento && (
                        <div className="card-subtle" style={{ borderColor: "var(--success-border)" }}>
                            <div className="kpi-label">Quitado Em</div>
                            <div className="mono text-success" style={{ fontWeight: 700, marginTop: "0.2rem" }}>
                                {formatDateBR(emp.data_pagamento)}
                            </div>
                        </div>
                    )}
                    {emp.telefone && (
                        <div className="card-subtle">
                            <div className="kpi-label">Telefone</div>
                            <div className="mono" style={{ fontWeight: 600, marginTop: "0.2rem" }}>
                                {emp.telefone}
                            </div>
                        </div>
                    )}
                </div>

                {/* Dados extras: Cartão, Cheque, Observações */}
                {isCartao && (
                    <div
                        className="card-subtle"
                        style={{
                            background: "var(--violet-soft)",
                            borderColor: "var(--violet-border)",
                            display: "flex",
                            flexWrap: "wrap",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: "0.85rem",
                        }}
                    >
                        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                            <CreditCard size={18} style={{ color: "var(--violet)" }} />
                            <div>
                                <div style={{ fontWeight: 700, fontSize: "0.9rem" }}>
                                    Retirada Mensal: {formatBRL(Number(emp.cartao_valor_retirada || 0), { hide: hideValues })} × {emp.cartao_quantidade_meses} meses
                                </div>
                                <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                                    NIS Final {emp.cartao_final_nis} · Dia padrão {getNisPayDay(emp.cartao_final_nis ?? 1, nisCalendar)}
                                </div>
                            </div>
                        </div>

                        {emp.cartao_senha && (
                            <button
                                type="button"
                                disabled={hideValues}
                                onClick={() => setShowPass((p) => !p)}
                                className="btn btn-secondary btn-sm"
                            >
                                Senha: <span className="mono">{showPass && !hideValues ? emp.cartao_senha : "••••"}</span>
                                {showPass && !hideValues ? <EyeOff size={14} /> : <Eye size={14} />}
                            </button>
                        )}
                    </div>
                )}

                {(emp.numero_cheque || emp.observacoes || emp.contrato_origem_id) && (
                    <div className="card-subtle" style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", alignItems: "center" }}>
                        {emp.numero_cheque && (
                            <span className="badge badge-neutral mono">
                                <FileCheck size={13} /> Cheque #{emp.numero_cheque}
                            </span>
                        )}
                        {emp.contrato_origem_id && (
                            <Link href={`/loans/${emp.contrato_origem_id}`} className="badge badge-accent">
                                <RefreshCw size={12} /> Ver contrato anterior
                            </Link>
                        )}
                        {emp.observacoes && (
                            <span style={{ fontSize: "0.86rem", color: "var(--text-secondary)" }}>
                                {emp.observacoes}
                            </span>
                        )}
                    </div>
                )}
            </section>

            {/* Histórico de Abatimentos / Amortizações do Principal */}
            {!isCartao && (amortizacoes.length > 0 || !summary.isPaid) && (
                <section className="card" style={{ marginBottom: "1.25rem" }}>
                    <div
                        style={{
                            display: "flex",
                            flexWrap: "wrap",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: "0.75rem",
                            marginBottom: amortizacoes.length > 0 ? "0.9rem" : 0,
                        }}
                    >
                        <div>
                            <h2 style={{ fontSize: "1.02rem", display: "flex", alignItems: "center", gap: "0.45rem" }}>
                                <ArrowDownCircle size={17} style={{ color: "var(--info)" }} />
                                Abatimentos do Saldo Devedor
                            </h2>
                            <p style={{ fontSize: "0.78rem", color: "var(--text-secondary)", marginTop: "0.15rem" }}>
                                Quando o cliente devolve parte do capital antes do vencimento, os juros futuros caem automaticamente sobre o novo saldo.
                            </p>
                        </div>

                        {!summary.isPaid && summary.principalRestante > 0 && (
                            <button
                                type="button"
                                onClick={() => {
                                    setAmortValorRaw("");
                                    setAmortData(todayStr);
                                    setAmortObs("");
                                    setAmortError(null);
                                    setAmortOpen(true);
                                }}
                                className="btn btn-secondary btn-sm"
                            >
                                <ArrowDownCircle size={14} /> Registrar Abatimento
                            </button>
                        )}
                    </div>

                    {amortizacoes.length > 0 && (
                        <div style={{ display: "flex", flexDirection: "column", gap: "0.55rem" }}>
                            {amortizacoes.map((a) => (
                                <div
                                    key={a.id}
                                    className="card-subtle"
                                    style={{
                                        display: "flex",
                                        flexWrap: "wrap",
                                        alignItems: "center",
                                        justifyContent: "space-between",
                                        gap: "0.75rem",
                                        borderColor: "var(--info-border)",
                                    }}
                                >
                                    <div>
                                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                                            <span className="badge badge-info mono">
                                                <Calendar size={11} /> {formatDateBR(a.data_amortizacao)}
                                            </span>
                                            {a.observacao && (
                                                <span style={{ fontSize: "0.84rem", color: "var(--text-secondary)" }}>
                                                    {a.observacao}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                    <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
                                        <span className="mono text-info" style={{ fontWeight: 800 }}>
                                            -{formatBRL(Number(a.valor_amortizado), { hide: hideValues })}
                                        </span>
                                        {!summary.isPaid && (
                                            <button
                                                type="button"
                                                onClick={() => setUndoAmortTarget(a)}
                                                className="btn btn-ghost btn-sm"
                                            >
                                                <RotateCcw size={13} /> Estornar
                                            </button>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </section>
            )}

            {/* Cronograma de Parcelas (Pendentes + Pagas com Estorno!) */}
            {parcelas.length > 0 && (
                <section className="card">
                    <div
                        style={{
                            display: "flex",
                            flexWrap: "wrap",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: "0.75rem",
                            marginBottom: "1rem",
                        }}
                    >
                        <h2 style={{ fontSize: "1.05rem" }}>
                            {isCartao ? "Cronograma de Retiradas (NIS)" : "Parcelas de Juros Mensais"}
                        </h2>

                        <div className="tabs-bar">
                            <button
                                type="button"
                                onClick={() => setParcelTabOverride("pendentes")}
                                className={`tab-btn ${parcelTab === "pendentes" ? "tab-btn-active" : ""}`}
                            >
                                Pendentes ({pendingParcels.length})
                            </button>
                            <button
                                type="button"
                                onClick={() => setParcelTabOverride("pagas")}
                                className={`tab-btn ${parcelTab === "pagas" ? "tab-btn-active" : ""}`}
                            >
                                Pagas ({paidParcels.length})
                            </button>
                        </div>
                    </div>

                    {parcelTab === "pendentes" ? (
                        pendingParcels.length === 0 ? (
                            <div className="empty-state" style={{ padding: "1.75rem 1rem" }}>
                                <div className="empty-state-icon" style={{ color: "var(--success)" }}>
                                    <CheckCircle2 size={20} />
                                </div>
                                <div style={{ fontWeight: 600 }}>Todas as parcelas foram recebidas!</div>
                                {!summary.isPaid && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setFinishDate(todayStr);
                                            setFinishOpen(true);
                                        }}
                                        className="btn btn-success btn-sm"
                                        style={{ marginTop: "0.35rem" }}
                                    >
                                        Finalizar Contrato Agora
                                    </button>
                                )}
                            </div>
                        ) : (
                            <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
                                {pendingParcels.map((p) => {
                                    const parcelWaUrl = getWhatsAppUrl(
                                        emp.telefone,
                                        `Olá ${emp.cliente_nome}! Lembrete da parcela #${p.numero}/${parcelas.length} (${formatMonthYearBR(p.mes_referencia)}) com vencimento em ${formatDateBR(p.dueDateStr)} no valor de ${formatBRL(p.encargos ? p.encargos.totalAtualizado : Number(p.valor_juros))}.`
                                    );
                                    return (
                                        <div
                                            key={p.id}
                                            className="card-subtle"
                                            style={{
                                                display: "flex",
                                                flexWrap: "wrap",
                                                alignItems: "center",
                                                justifyContent: "space-between",
                                                gap: "0.75rem",
                                                borderColor: p.isOverdue
                                                    ? "var(--danger-border)"
                                                    : p.isToday
                                                        ? "var(--warning-border)"
                                                        : "var(--border-subtle)",
                                            }}
                                        >
                                            <div>
                                                <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                                                    <span className="badge badge-neutral mono">
                                                        #{p.numero}/{parcelas.length}
                                                    </span>
                                                    <strong style={{ fontSize: "0.94rem" }}>{formatMonthYearBR(p.mes_referencia)}</strong>
                                                    <span
                                                        className={`badge ${
                                                            p.isOverdue
                                                                ? "badge-danger"
                                                                : p.isToday
                                                                    ? "badge-warning"
                                                                    : "badge-neutral"
                                                        }`}
                                                    >
                                                        {p.isOverdue
                                                            ? `Atrasada (${p.encargos?.diasAtraso || 0}d)`
                                                            : p.isToday
                                                                ? "Vence Hoje"
                                                                : "A vencer"}
                                                    </span>
                                                </div>
                                                <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)", marginTop: "0.2rem" }}>
                                                    Vencimento exato: <span className="mono">{formatDateBR(p.dueDateStr)}</span>
                                                    {p.encargos && (p.encargos.multa > 0 || p.encargos.mora > 0) && (
                                                        <span className="text-danger">
                                                            {" · "}Atualizado c/ encargos:{" "}
                                                            <strong className="mono">
                                                                {formatBRL(p.encargos.totalAtualizado, { hide: hideValues })}
                                                            </strong>
                                                        </span>
                                                    )}
                                                </div>
                                            </div>

                                            <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", flexWrap: "wrap" }}>
                                                <span className="mono" style={{ fontWeight: 800, fontSize: "0.98rem" }}>
                                                    {formatBRL(Number(p.valor_juros), { hide: hideValues })}
                                                </span>
                                                {parcelWaUrl && (
                                                    <a
                                                        href={parcelWaUrl}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="btn btn-secondary btn-sm"
                                                        title="Cobrar parcela no WhatsApp"
                                                    >
                                                        <MessageCircle size={14} />
                                                    </a>
                                                )}
                                                <button
                                                    type="button"
                                                    disabled={summary.isPaid || payingParcelId !== null}
                                                    onClick={() => {
                                                        setPayParcelDate(todayStr);
                                                        setPayParcelModal(p);
                                                    }}
                                                    className="btn btn-success btn-sm"
                                                >
                                                    <CheckCircle2 size={14} />
                                                    {payingParcelId === p.id
                                                        ? "Confirmando..."
                                                        : isCartao
                                                            ? "Confirmar Retirada"
                                                            : "Receber Juros"}
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )
                    ) : paidParcels.length === 0 ? (
                        <div className="empty-state" style={{ padding: "1.75rem 1rem" }}>
                            <div style={{ fontWeight: 600 }}>Nenhuma parcela paga ainda</div>
                        </div>
                    ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
                            {paidParcels.map((p) => {
                                const receiptWaUrl = getWhatsAppUrl(
                                    emp.telefone,
                                    `Olá ${emp.cliente_nome}! Confirmamos o recebimento da parcela #${p.numero}/${parcelas.length} (${formatMonthYearBR(p.mes_referencia)}) no valor de ${formatBRL(Number(p.valor_juros))}${p.pago_em ? ` em ${formatDateBR(p.pago_em)}` : ""}. Obrigado!`
                                );
                                return (
                                    <div
                                        key={p.id}
                                        className="card-subtle"
                                        style={{
                                            display: "flex",
                                            flexWrap: "wrap",
                                            alignItems: "center",
                                            justifyContent: "space-between",
                                            gap: "0.75rem",
                                            borderColor: "var(--success-border)",
                                        }}
                                    >
                                        <div>
                                            <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                                                <span className="badge badge-neutral mono">
                                                    #{p.numero}/{parcelas.length}
                                                </span>
                                                <strong style={{ fontSize: "0.94rem" }}>{formatMonthYearBR(p.mes_referencia)}</strong>
                                                <span className="badge badge-success">Recebida</span>
                                                {p.auto_quitado && (
                                                    <span className="badge badge-neutral">Via Quitação</span>
                                                )}
                                            </div>
                                            <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)", marginTop: "0.2rem" }}>
                                                Venc. <span className="mono">{formatDateBR(p.dueDateStr)}</span>
                                                {p.pago_em && (
                                                    <>
                                                        {" · "}Pago em <span className="mono text-success">{formatDateBR(p.pago_em)}</span>
                                                    </>
                                                )}
                                            </div>
                                        </div>

                                        <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", flexWrap: "wrap" }}>
                                            <span className="mono text-success" style={{ fontWeight: 700 }}>
                                                {formatBRL(Number(p.valor_juros), { hide: hideValues })}
                                            </span>
                                            {receiptWaUrl && (
                                                <a
                                                    href={receiptWaUrl}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="btn btn-secondary btn-sm"
                                                    title="Enviar comprovante no WhatsApp"
                                                >
                                                    <MessageCircle size={14} /> Comprovante
                                                </a>
                                            )}
                                            {!summary.isPaid && (
                                                <button
                                                    type="button"
                                                    onClick={() => setUndoParcelTarget(p)}
                                                    className="btn btn-ghost btn-sm"
                                                >
                                                    <RotateCcw size={14} /> Estornar
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </section>
            )}

            {/* Modal: Receber Parcela com Data Customizada */}
            <Modal
                isOpen={Boolean(payParcelModal)}
                onClose={() => setPayParcelModal(null)}
                title={isCartao ? "Confirmar Retirada NIS" : "Receber Parcela de Juros"}
                subtitle={
                    payParcelModal
                        ? `Parcela #${payParcelModal.numero}/${parcelas.length} · ${formatMonthYearBR(payParcelModal.mes_referencia)}`
                        : undefined
                }
                size="sm"
                disableBackdropClose={payingParcelId !== null}
                footer={
                    <>
                        <button
                            type="button"
                            onClick={() => setPayParcelModal(null)}
                            className="btn btn-secondary"
                            disabled={payingParcelId !== null}
                        >
                            Cancelar
                        </button>
                        <button
                            type="submit"
                            form="pay-parcel-form"
                            className="btn btn-success"
                            disabled={payingParcelId !== null}
                        >
                            <CheckCircle2 size={15} />
                            {payingParcelId ? "Salvando..." : "Confirmar"}
                        </button>
                    </>
                }
            >
                <form id="pay-parcel-form" onSubmit={handleConfirmPayParcel}>
                    <div className="card-subtle" style={{ marginBottom: "0.9rem" }}>
                        <div className="kpi-label">Valor da Parcela</div>
                        <div className="mono text-success" style={{ fontSize: "1.25rem", fontWeight: 800, marginTop: "0.2rem" }}>
                            {formatBRL(Number(payParcelModal?.valor_juros || 0), { hide: hideValues })}
                        </div>
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                        <label htmlFor="parcel-pay-date" className="label">Data do Recebimento</label>
                        <input
                            id="parcel-pay-date"
                            type="date"
                            required
                            value={payParcelDate}
                            onChange={(e) => setPayParcelDate(e.target.value)}
                            className="input mono"
                        />
                    </div>
                </form>
            </Modal>

            {/* Modal: Quitar Contrato com Data Customizada */}
            <Modal
                isOpen={finishOpen}
                onClose={() => setFinishOpen(false)}
                title="Quitar Contrato"
                subtitle={emp.cliente_nome}
                size="sm"
                disableBackdropClose={finishing}
                footer={
                    <>
                        <button type="button" onClick={() => setFinishOpen(false)} className="btn btn-secondary" disabled={finishing}>
                            Cancelar
                        </button>
                        <button type="submit" form="finish-loan-form" className="btn btn-success" disabled={finishing}>
                            <CheckCircle2 size={15} />
                            {finishing ? "Quitando..." : "Confirmar Quitação"}
                        </button>
                    </>
                }
            >
                <form id="finish-loan-form" onSubmit={handleConfirmFinish}>
                    <p style={{ fontSize: "0.86rem", color: "var(--text-secondary)", marginBottom: "0.85rem" }}>
                        Confirmar o recebimento do saldo restante de{" "}
                        <strong className="mono text-primary">
                            {formatBRL(summary.remainingAmount, { hide: hideValues })}
                        </strong>
                        ? Eventuais parcelas em aberto serão quitadas automaticamente (e restauradas caso você reabra o contrato).
                    </p>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                        <label htmlFor="finish-loan-date" className="label">Data da Quitação</label>
                        <input
                            id="finish-loan-date"
                            type="date"
                            required
                            value={finishDate}
                            onChange={(e) => setFinishDate(e.target.value)}
                            className="input mono"
                        />
                    </div>
                </form>
            </Modal>

            {/* Modal: Registrar Abatimento / Amortização Parcial */}
            <Modal
                isOpen={amortOpen}
                onClose={() => setAmortOpen(false)}
                title="Abater Saldo Devedor"
                subtitle={`Saldo principal atual: ${formatBRL(summary.principalRestante, { hide: hideValues })}`}
                size="md"
                disableBackdropClose={amortSubmitting}
                footer={
                    <>
                        <button type="button" onClick={() => setAmortOpen(false)} className="btn btn-secondary" disabled={amortSubmitting}>
                            Cancelar
                        </button>
                        <button
                            type="submit"
                            form="amort-form"
                            className="btn btn-primary"
                            disabled={amortSubmitting || !amortPreview || amortPreview.exceeds}
                        >
                            <ArrowDownCircle size={15} />
                            {amortSubmitting ? "Aplicando..." : "Confirmar Abatimento"}
                        </button>
                    </>
                }
            >
                <form id="amort-form" onSubmit={handleSubmitAmortizacao} style={{ display: "flex", flexDirection: "column", gap: "0.9rem" }}>
                    {amortError && (
                        <div className="card-subtle" style={{ background: "var(--danger-soft)", borderColor: "var(--danger-border)", color: "var(--danger)", fontSize: "0.84rem" }}>
                            {amortError}
                        </div>
                    )}

                    <div className="grid-2">
                        <div className="form-group" style={{ marginBottom: 0 }}>
                            <label htmlFor="amort-val" className="label">Valor Pago do Capital (R$) *</label>
                            <input
                                id="amort-val"
                                type="text"
                                inputMode="decimal"
                                required
                                placeholder="3.000,00"
                                value={amortValorRaw}
                                onChange={(e) => setAmortValorRaw(formatCurrencyInput(e.target.value))}
                                className="input mono"
                            />
                        </div>
                        <div className="form-group" style={{ marginBottom: 0 }}>
                            <label htmlFor="amort-date" className="label">Data do Abatimento *</label>
                            <input
                                id="amort-date"
                                type="date"
                                required
                                value={amortData}
                                onChange={(e) => setAmortData(e.target.value)}
                                className="input mono"
                            />
                        </div>
                    </div>

                    <div className="form-group" style={{ marginBottom: 0 }}>
                        <label htmlFor="amort-obs" className="label">Observação (Opcional)</label>
                        <input
                            id="amort-obs"
                            type="text"
                            placeholder="Ex: PIX parcial, devolução de parte do capital..."
                            value={amortObs}
                            onChange={(e) => setAmortObs(e.target.value)}
                            className="input"
                        />
                    </div>

                    {amortPreview && (
                        <div
                            className="card-subtle"
                            style={{
                                borderColor: amortPreview.exceeds ? "var(--danger-border)" : "var(--info-border)",
                                background: amortPreview.exceeds ? "var(--danger-soft)" : "var(--info-soft)",
                            }}
                        >
                            {amortPreview.exceeds ? (
                                <div style={{ color: "var(--danger)", fontSize: "0.84rem" }}>
                                    Valor superior ao saldo principal restante ({formatBRL(summary.principalRestante)}). Use &ldquo;Quitar Contrato&rdquo; para encerrar.
                                </div>
                            ) : (
                                <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem", fontSize: "0.84rem" }}>
                                    <div>
                                        Novo saldo devedor principal:{" "}
                                        <strong className="mono text-primary">
                                            {formatBRL(amortPreview.novoPrincipal)}
                                        </strong>
                                    </div>
                                    {emp.cobranca_mensal ? (
                                        <div>
                                            Parcela mensal pendente cairá de{" "}
                                            <span className="mono">{formatBRL(amortPreview.jurosMensalAtual)}</span> para{" "}
                                            <strong className="mono text-success">
                                                {formatBRL(amortPreview.jurosMensalNovo)}
                                            </strong>{" "}
                                            (-{formatBRL(amortPreview.economiaMensal)}/mês) automaticamente!
                                        </div>
                                    ) : isAntecipado ? (
                                        <div>
                                            Juros já retidos na origem permanecem garantidos; saldo a devolver no vencimento cai para{" "}
                                            <strong className="mono text-primary">{formatBRL(amortPreview.novoPrincipal)}</strong>.
                                        </div>
                                    ) : amortPreview.jurosTotalNovo !== null ? (
                                        <div>
                                            Juros totais pró-rata recalculados (por trecho diário):{" "}
                                            <strong className="mono text-success">
                                                {formatBRL(amortPreview.jurosTotalNovo)}
                                            </strong>
                                            .
                                        </div>
                                    ) : null}
                                </div>
                            )}
                        </div>
                    )}
                </form>
            </Modal>

            {/* Modal: Renovar / Rolar Contrato */}
            <Modal
                isOpen={renewOpen}
                onClose={() => setRenewOpen(false)}
                title="Renovar / Rolar Contrato"
                subtitle={`Encerra o contrato atual de ${emp.cliente_nome} e abre o novo contrato vinculado`}
                size="md"
                disableBackdropClose={renewSubmitting}
                footer={
                    <>
                        <button type="button" onClick={() => setRenewOpen(false)} className="btn btn-secondary" disabled={renewSubmitting}>
                            Cancelar
                        </button>
                        <button type="submit" form="renew-loan-form" className="btn btn-primary" disabled={renewSubmitting}>
                            <RefreshCw size={15} />
                            {renewSubmitting ? "Renovando..." : "Confirmar Renovação"}
                        </button>
                    </>
                }
            >
                <form id="renew-loan-form" onSubmit={handleSubmitRenew} style={{ display: "flex", flexDirection: "column", gap: "0.9rem" }}>
                    {renewError && (
                        <div className="card-subtle" style={{ background: "var(--danger-soft)", borderColor: "var(--danger-border)", color: "var(--danger)", fontSize: "0.84rem" }}>
                            {renewError}
                        </div>
                    )}
                    <div className="grid-2">
                        <div className="form-group" style={{ marginBottom: 0 }}>
                            <label htmlFor="renew-val" className="label">Novo Capital (R$) *</label>
                            <input
                                id="renew-val"
                                type="text"
                                inputMode="decimal"
                                required
                                value={renewValorRaw}
                                onChange={(e) => setRenewValorRaw(formatCurrencyInput(e.target.value))}
                                className="input mono"
                            />
                        </div>
                        <div className="form-group" style={{ marginBottom: 0 }}>
                            <label htmlFor="renew-rate" className="label">Taxa (% a.m.) *</label>
                            <input
                                id="renew-rate"
                                type="number"
                                step="0.01"
                                min="0"
                                required
                                value={renewTaxa}
                                onChange={(e) => setRenewTaxa(e.target.value)}
                                className="input mono"
                            />
                        </div>
                    </div>
                    <div className="grid-2">
                        <div className="form-group" style={{ marginBottom: 0 }}>
                            <label htmlFor="renew-start" className="label">Início *</label>
                            <input
                                id="renew-start"
                                type="date"
                                required
                                value={renewInicio}
                                onChange={(e) => setRenewInicio(e.target.value)}
                                className="input mono"
                            />
                        </div>
                        <div className="form-group" style={{ marginBottom: 0 }}>
                            <label htmlFor="renew-end" className="label">Vencimento *</label>
                            <input
                                id="renew-end"
                                type="date"
                                required
                                value={renewFim}
                                onChange={(e) => setRenewFim(e.target.value)}
                                className="input mono"
                            />
                        </div>
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem", fontSize: "0.84rem" }}>
                        <label style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", cursor: "pointer" }}>
                            <input
                                type="checkbox"
                                checked={renewAntecipado}
                                onChange={(e) => {
                                    setRenewAntecipado(e.target.checked);
                                    if (e.target.checked) setRenewMensal(false);
                                }}
                            />
                            Juros Antecipados
                        </label>
                        <label style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", cursor: "pointer" }}>
                            <input
                                type="checkbox"
                                checked={renewMensal}
                                onChange={(e) => {
                                    setRenewMensal(e.target.checked);
                                    if (e.target.checked) setRenewAntecipado(false);
                                }}
                            />
                            Juros Mensais (Modelo 2)
                        </label>
                    </div>
                    {renewPreview.isValidDates && (
                        <div className="card-subtle" style={{ fontSize: "0.84rem" }}>
                            Prazo: <strong className="mono">{renewPreview.days}d</strong> · Lucro previsto:{" "}
                            <strong className="mono text-success">
                                {formatBRL(renewPreview.totalInterest, { showSign: true })}
                            </strong>{" "}
                            · Receber no fim: <strong className="mono">{formatBRL(renewPreview.totalReceive)}</strong>
                        </div>
                    )}
                </form>
            </Modal>

            {/* Modais de Confirmação */}
            <ConfirmationModal
                isOpen={suggestFinishOpen}
                onClose={() => setSuggestFinishOpen(false)}
                title="Todas as Retiradas Concluídas!"
                description={`Você acabou de confirmar a última retirada do cartão de ${emp.cliente_nome}. Deseja marcar o contrato inteiro como Quitado agora?`}
                confirmText="Sim, Finalizar Contrato"
                cancelText="Deixar Ativo"
                type="success"
                onConfirm={async () => {
                    await marcarEmprestimoPago(emp.id, todayStr);
                    setSuggestFinishOpen(false);
                }}
            />

            <ConfirmationModal
                isOpen={reopenOpen}
                onClose={() => setReopenOpen(false)}
                title="Reabrir Contrato"
                description={`Deseja reabrir o contrato de ${emp.cliente_nome} para o status Ativo? Parcelas que foram quitadas automaticamente na finalização voltarão para Pendente.`}
                confirmText="Reabrir"
                type="warning"
                onConfirm={async () => {
                    await desfazerPagamentoEmprestimo(emp.id);
                    setReopenOpen(false);
                }}
            />

            <ConfirmationModal
                isOpen={Boolean(undoParcelTarget)}
                onClose={() => setUndoParcelTarget(null)}
                title="Estornar Parcela"
                description={`Deseja estornar a parcela de ${undoParcelTarget ? formatMonthYearBR(undoParcelTarget.mes_referencia) : ""} para Pendente?`}
                confirmText="Estornar"
                type="warning"
                onConfirm={async () => {
                    if (!undoParcelTarget) return;
                    await desfazerParcelaJuros(undoParcelTarget.id);
                    setUndoParcelTarget(null);
                }}
            />

            <ConfirmationModal
                isOpen={Boolean(undoAmortTarget)}
                onClose={() => setUndoAmortTarget(null)}
                title="Estornar Abatimento"
                description={`Deseja estornar o abatimento de ${undoAmortTarget ? formatBRL(Number(undoAmortTarget.valor_amortizado)) : ""}? O saldo devedor e os juros das parcelas pendentes serão recalculados automaticamente.`}
                confirmText="Estornar Abatimento"
                type="warning"
                onConfirm={async () => {
                    if (!undoAmortTarget) return;
                    await estornarAmortizacao(undoAmortTarget.id);
                    setUndoAmortTarget(null);
                }}
            />

            <DeleteConfirmModal
                isOpen={deleteOpen}
                onClose={() => setDeleteOpen(false)}
                itemName={emp.cliente_nome}
                isDeleting={deleting}
                onConfirm={async () => {
                    setDeleting(true);
                    try {
                        await deletarEmprestimo(emp.id);
                        router.replace("/loans");
                    } finally {
                        setDeleting(false);
                    }
                }}
            />
        </div>
    );
}
