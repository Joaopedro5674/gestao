"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
    Plus,
    Trash2,
    Save,
    Share2,
    Banknote,
    CreditCard,
    CheckCircle2,
    AlertTriangle,
    RotateCcw,
    Zap,
    Target,
    ChevronDown,
    ChevronUp,
    ExternalLink,
} from "lucide-react";
import { useApp } from "@/context/AppContext";
import { useToast } from "./ToastProvider";
import Modal from "./ui/Modal";
import { addDaysYmd, formatDateBR, getTodayBRT, isValidYmd } from "@/utils/dateBrt";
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

const STORAGE_KEY = "gestao_simulador_v4";

interface SimulationItem {
    id: string;
    tipo: "comum" | "cartao";
    clienteNome: string;
    telefone: string;
    valorRaw: string;
    taxaMensal: string;
    dataInicio: string;
    dataFim: string;
    cobrancaMensal: boolean;
    jurosAntecipados: boolean;
    retiradaRaw: string;
    qtdMeses: number;
    finalNis: number;
    cartaoSenha: string;
    numeroCheque: string;
    observacoes: string;
    showExtras: boolean;
    targetProfitRaw: string;
    salvo: boolean;
}

function createDefaultSimulation(tipo: "comum" | "cartao" = "comum"): SimulationItem {
    const today = getTodayBRT();
    return {
        id: `sim-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        tipo,
        clienteNome: "",
        telefone: "",
        valorRaw: tipo === "cartao" ? "2.000,00" : "10.000,00",
        taxaMensal: "2",
        dataInicio: today,
        dataFim: addDaysYmd(today, 30),
        cobrancaMensal: tipo === "cartao",
        jurosAntecipados: false,
        retiradaRaw: "450,00",
        qtdMeses: 6,
        finalNis: 1,
        cartaoSenha: "",
        numeroCheque: "",
        observacoes: "",
        showExtras: false,
        targetProfitRaw: "",
        salvo: false,
    };
}

interface LoanCalculatorModalProps {
    isOpen: boolean;
    onClose: () => void;
}

export default function LoanCalculatorModal({ isOpen, onClose }: LoanCalculatorModalProps) {
    if (!isOpen) return null;
    return <LoanCalculatorContent onClose={onClose} />;
}

function LoanCalculatorContent({ onClose }: { onClose: () => void }) {
    const router = useRouter();
    const { nisCalendar, adicionarEmprestimo } = useApp();
    const { showToast } = useToast();

    const [sims, setSims] = useState<SimulationItem[]>(() => {
        try {
            const raw = sessionStorage.getItem(STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed) && parsed.length > 0) {
                    return parsed.map((item) => ({
                        ...createDefaultSimulation(item.tipo === "cartao" ? "cartao" : "comum"),
                        ...item,
                    }));
                }
            }
        } catch {
            // ignore
        }
        return [createDefaultSimulation("comum")];
    });

    const [savingId, setSavingId] = useState<string | null>(null);
    const [savingAll, setSavingAll] = useState(false);
    const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const latestSimsRef = useRef(sims);

    useEffect(() => {
        latestSimsRef.current = sims;
    }, [sims]);

    const flushStorage = () => {
        try {
            sessionStorage.setItem(STORAGE_KEY, JSON.stringify(latestSimsRef.current));
        } catch {
            // ignore
        }
    };

    useEffect(() => {
        if (persistTimerRef.current) clearTimeout(persistTimerRef.current);
        persistTimerRef.current = setTimeout(flushStorage, 300);

        return () => {
            if (persistTimerRef.current) clearTimeout(persistTimerRef.current);
            flushStorage();
        };
    }, [sims]);

    const handleClose = () => {
        flushStorage();
        onClose();
    };

    const updateSim = (id: string, patch: Partial<SimulationItem>) => {
        setSims((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch, salvo: false } : s)));
    };

    const addSim = (tipo: "comum" | "cartao" = "comum") => {
        setSims((prev) => [...prev, createDefaultSimulation(tipo)]);
    };

    const removeSim = (id: string) => {
        setSims((prev) => (prev.length > 1 ? prev.filter((s) => s.id !== id) : [createDefaultSimulation("comum")]));
    };

    const resetAll = () => {
        const fresh = [createDefaultSimulation("comum")];
        setSims(fresh);
        try {
            sessionStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
        } catch {
            // ignore
        }
    };

    // Modo reverso: dado um lucro desejado em R$, calcula taxa mensal (Comum) ou retirada mensal (Cartão)
    const applyTargetProfit = (sim: SimulationItem, days: number) => {
        const principal = parseCurrencyInput(sim.valorRaw);
        const targetProfit = parseCurrencyInput(sim.targetProfitRaw);
        if (principal <= 0 || targetProfit <= 0) {
            showToast("Informe o valor emprestado e o lucro desejado para calcular.", "warning");
            return;
        }
        if (sim.tipo === "cartao") {
            const safeMonths = Math.max(1, Math.min(60, sim.qtdMeses));
            const neededWithdrawal = roundMoney((principal + targetProfit) / safeMonths);
            updateSim(sim.id, { retiradaRaw: formatNumberToInput(neededWithdrawal) });
            showToast(`Retirada ajustada para ${formatBRL(neededWithdrawal)}/mês`, "success");
        } else {
            const safeDays = Math.max(1, days);
            const neededMonthlyRate = roundMoney(((targetProfit / principal) * (30 / safeDays)) * 100);
            updateSim(sim.id, { taxaMensal: String(neededMonthlyRate) });
            showToast(`Taxa ajustada para ${neededMonthlyRate.toFixed(2).replace(".", ",")}% a.m.`, "success");
        }
    };

    const computed = useMemo(() => {
        return sims.map((sim) => {
            const principal = parseCurrencyInput(sim.valorRaw);
            const validStart = isValidYmd(sim.dataInicio);

            if (sim.tipo === "cartao") {
                const retirada = parseCurrencyInput(sim.retiradaRaw);
                const safeMonths = Math.max(1, Math.min(60, Math.floor(Number(sim.qtdMeses) || 1)));
                const fin = calcularFinanceiroCartao(principal, retirada, safeMonths);
                const cron = calcularCronogramaCartao(sim.dataInicio, sim.finalNis, safeMonths, retirada, nisCalendar);
                const tirMensal = calcularTirMensalCartao(principal, retirada, safeMonths);
                return {
                    sim,
                    principal,
                    totalReceive: fin.total,
                    valorLiquidoEntregue: principal,
                    profit: fin.profit,
                    rateMonthly: fin.monthlyEquivalentRate,
                    tirMensal,
                    days: cron.dias,
                    dataFim: cron.dataFim,
                    isLoss: fin.isLoss,
                    isAntecipado: false,
                    valid: principal > 0 && retirada > 0 && safeMonths >= 1 && cron.isValidDates,
                    installments: cron.installments,
                };
            }

            const rate = Math.max(0, parseFloat(sim.taxaMensal.replace(",", ".")) || 0);
            const effectiveAntecipado = Boolean(sim.jurosAntecipados && !sim.cobrancaMensal);
            const fin = calcularFinanceiroComum(principal, rate, sim.dataInicio, sim.dataFim, {
                jurosAntecipados: effectiveAntecipado,
            });
            const installments =
                sim.cobrancaMensal && !effectiveAntecipado && fin.isValidDates
                    ? gerarCronogramaParcelas({
                          tipo: "comum",
                          cobrancaMensal: true,
                          jurosAntecipados: false,
                          valorEmprestado: principal,
                          jurosMensal: rate,
                          dataInicio: sim.dataInicio,
                          dataFim: sim.dataFim,
                          nisCalendar,
                      })
                    : [];

            const installmentsSum =
                installments.length > 0
                    ? roundMoney(installments.reduce((acc, inst) => acc + inst.valor_juros, 0))
                    : fin.totalInterest;
            const profit =
                sim.cobrancaMensal && !effectiveAntecipado && installments.length > 0
                    ? installmentsSum
                    : fin.totalInterest;
            const totalReceive = effectiveAntecipado
                ? fin.totalReceive
                : roundMoney(principal + profit);

            return {
                sim,
                principal,
                totalReceive,
                valorLiquidoEntregue: fin.valorLiquidoEntregue,
                profit,
                rateMonthly: rate,
                tirMensal: rate,
                days: fin.days,
                dataFim: sim.dataFim,
                isLoss: effectiveAntecipado && profit >= principal && principal > 0,
                isAntecipado: effectiveAntecipado,
                valid: validStart && principal > 0 && fin.isValidDates && !(effectiveAntecipado && profit >= principal),
                installments,
            };
        });
    }, [sims, nisCalendar]);

    const consolidated = useMemo(() => {
        const valids = computed.filter((c) => c.valid);
        return {
            count: valids.length,
            principal: roundMoney(valids.reduce((a, c) => a + c.principal, 0)),
            profit: roundMoney(valids.reduce((a, c) => a + c.profit, 0)),
            total: roundMoney(valids.reduce((a, c) => a + c.totalReceive, 0)),
        };
    }, [computed]);

    const saveSingle = async (item: (typeof computed)[number]) => {
        if (!item.valid) {
            showToast("Preencha valores e datas válidos antes de salvar.", "error");
            return;
        }
        const nome = item.sim.clienteNome.trim();
        if (!nome) {
            showToast("Informe o nome do cliente para salvar o empréstimo.", "error");
            return;
        }

        setSavingId(item.sim.id);
        try {
            await adicionarEmprestimo({
                cliente_nome: nome,
                telefone: item.sim.telefone.trim() || null,
                valor_emprestado: roundMoney(item.principal),
                juros_mensal: Number(Math.max(0, Number(item.rateMonthly) || 0).toFixed(6)),
                dias_contratados: Math.max(1, item.days),
                juros_total_contratado: roundMoney(Math.max(0, item.profit)),
                data_inicio: item.sim.dataInicio,
                data_fim: item.dataFim,
                status: "ativo",
                tipo: item.sim.tipo,
                cobranca_mensal: item.sim.tipo === "cartao" ? true : Boolean(item.sim.cobrancaMensal && !item.isAntecipado),
                juros_antecipados: item.isAntecipado,
                cartao_senha: item.sim.tipo === "cartao" ? item.sim.cartaoSenha.trim() || null : null,
                cartao_valor_retirada: item.sim.tipo === "cartao" ? parseCurrencyInput(item.sim.retiradaRaw) : null,
                cartao_final_nis: item.sim.tipo === "cartao" ? item.sim.finalNis : null,
                cartao_quantidade_meses: item.sim.tipo === "cartao" ? Math.max(1, Math.min(60, item.sim.qtdMeses)) : null,
                numero_cheque: item.sim.numeroCheque.trim() || null,
                observacoes: item.sim.observacoes.trim() || null,
            });
            setSims((prev) => prev.map((s) => (s.id === item.sim.id ? { ...s, salvo: true } : s)));
        } finally {
            setSavingId(null);
        }
    };

    const openInForm = (item: (typeof computed)[number]) => {
        const sp = new URLSearchParams();
        sp.set("prefill", "1");
        sp.set(
            "type",
            item.sim.tipo === "cartao"
                ? "cartao"
                : item.isAntecipado
                    ? "antecipado"
                    : "mensal"
        );
        if (item.sim.clienteNome.trim()) sp.set("cliente", item.sim.clienteNome.trim());
        if (item.sim.valorRaw) sp.set("valor", item.sim.valorRaw);
        if (item.sim.dataInicio) sp.set("inicio", item.sim.dataInicio);
        if (item.sim.tipo === "cartao") {
            if (item.sim.retiradaRaw) sp.set("retirada", item.sim.retiradaRaw);
            sp.set("meses", String(Math.max(1, Math.min(60, item.sim.qtdMeses))));
            sp.set("nis", String(item.sim.finalNis));
        } else {
            sp.set("taxa", item.sim.taxaMensal);
            if (item.sim.dataFim) sp.set("fim", item.sim.dataFim);
            if (item.sim.cobrancaMensal && !item.isAntecipado) sp.set("mensal", "1");
            if (item.isAntecipado) sp.set("antecipado", "1");
        }
        if (item.sim.telefone.trim()) sp.set("tel", item.sim.telefone.trim());
        if (item.sim.numeroCheque.trim()) sp.set("cheque", item.sim.numeroCheque.trim());
        if (item.sim.observacoes.trim()) sp.set("obs", item.sim.observacoes.trim());

        handleClose();
        router.push(`/loans/new?${sp.toString()}`);
    };

    const saveAll = async () => {
        const targets = computed.filter((c) => c.valid && !c.sim.salvo && c.sim.clienteNome.trim());
        if (targets.length === 0) {
            showToast("Preencha o nome do cliente nas simulações válidas para salvar em lote.", "info");
            return;
        }
        setSavingAll(true);
        try {
            for (const item of targets) {
                await saveSingle(item);
            }
        } finally {
            setSavingAll(false);
        }
    };

    const handleShareWhatsApp = () => {
        const lines = computed
            .filter((c) => c.valid)
            .map((c, idx) => {
                const title = c.sim.clienteNome.trim() || `Simulação #${idx + 1}`;
                const mod =
                    c.sim.tipo === "cartao"
                        ? `Cartão (${c.sim.qtdMeses}m NIS ${c.sim.finalNis})`
                        : c.isAntecipado
                            ? `Juros Antecipados (${c.rateMonthly}% a.m.)`
                            : c.sim.cobrancaMensal
                                ? `Juros Mensais (${c.rateMonthly}% a.m.)`
                                : `Pagamento Único (${c.rateMonthly}% a.m.)`;
                return [
                    `*${title}* (${mod})`,
                    c.isAntecipado
                        ? `• Face: ${formatBRL(c.principal)} | Entregue Líq.: ${formatBRL(c.valorLiquidoEntregue)} | Juros Retidos: ${formatBRL(c.profit)}`
                        : `• Valor: ${formatBRL(c.principal)}`,
                    `• Período: ${formatDateBR(c.sim.dataInicio)} a ${formatDateBR(c.dataFim)} (${c.days}d)`,
                    `• Total no Vencimento: *${formatBRL(c.totalReceive)}* (Lucro: ${formatBRL(c.profit)})`,
                ].join("\n");
            });

        if (lines.length === 0) return;
        const msg = `📊 *Simulação de Empréstimo*\n\n${lines.join("\n\n")}`;
        window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, "_blank", "noopener,noreferrer");
    };

    return (
        <Modal
            isOpen
            onClose={handleClose}
            title="Simulador de Empréstimos"
            subtitle="Compare cenários em tempo real com juros diários, antecipados, modo reverso e TIR real."
            size="xl"
            footer={
                <>
                    <button type="button" onClick={resetAll} className="btn btn-ghost btn-sm" style={{ marginRight: "auto" }}>
                        <RotateCcw size={14} /> Limpar
                    </button>
                    <button type="button" onClick={handleShareWhatsApp} className="btn btn-secondary btn-sm">
                        <Share2 size={14} /> WhatsApp
                    </button>
                    {computed.length > 1 && (
                        <button type="button" onClick={() => void saveAll()} className="btn btn-success btn-sm" disabled={savingAll}>
                            <Save size={14} /> {savingAll ? "Salvando..." : "Salvar Todas"}
                        </button>
                    )}
                    <button type="button" onClick={handleClose} className="btn btn-primary btn-sm">
                        Fechar
                    </button>
                </>
            }
        >
            <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
                {/* Barra de Ação */}
                <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "0.75rem" }}>
                    <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                        <button
                            type="button"
                            onClick={() =>
                                setSims((prev) => [
                                    ...prev,
                                    { ...createDefaultSimulation("comum"), jurosAntecipados: true, cobrancaMensal: false },
                                ])
                            }
                            className="btn btn-secondary btn-sm"
                        >
                            <Zap size={14} /> + Antecipado
                        </button>
                        <button
                            type="button"
                            onClick={() =>
                                setSims((prev) => [
                                    ...prev,
                                    { ...createDefaultSimulation("comum"), cobrancaMensal: true, jurosAntecipados: false },
                                ])
                            }
                            className="btn btn-secondary btn-sm"
                        >
                            <Plus size={14} /> + Juros Mensais
                        </button>
                        <button type="button" onClick={() => addSim("cartao")} className="btn btn-secondary btn-sm">
                            <CreditCard size={14} /> + Cartão NIS
                        </button>
                    </div>

                    {consolidated.count > 1 && (
                        <div style={{ display: "flex", gap: "0.55rem", flexWrap: "wrap", fontSize: "0.8rem" }}>
                            <span className="badge badge-neutral mono">Total Emp.: {formatBRL(consolidated.principal)}</span>
                            <span className={`badge mono ${consolidated.profit < 0 ? "badge-danger" : "badge-success"}`}>
                                Lucro Total: {formatBRL(consolidated.profit, { showSign: true })}
                            </span>
                            <span className="badge badge-accent mono">Retorno: {formatBRL(consolidated.total)}</span>
                        </div>
                    )}
                </div>

                {/* Lista de Simulações */}
                {computed.map((item, idx) => {
                    const { sim } = item;
                    return (
                        <div
                            key={sim.id}
                            className="card"
                            style={{
                                borderColor: sim.salvo
                                    ? "var(--success-border)"
                                    : item.isLoss
                                        ? "var(--danger-border)"
                                        : "var(--border-default)",
                                display: "flex",
                                flexDirection: "column",
                                gap: "0.9rem",
                            }}
                        >
                            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "0.6rem" }}>
                                <div className="tabs-bar" style={{ padding: "0.2rem" }}>
                                    <button
                                        type="button"
                                        onClick={() =>
                                            updateSim(sim.id, {
                                                tipo: "comum",
                                                cobrancaMensal: false,
                                                jurosAntecipados: true,
                                            })
                                        }
                                        className={`tab-btn ${sim.tipo === "comum" && sim.jurosAntecipados ? "tab-btn-active" : ""}`}
                                        style={{ padding: "0.35rem 0.65rem", fontSize: "0.76rem" }}
                                    >
                                        <Zap size={13} /> Antecipado
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() =>
                                            updateSim(sim.id, {
                                                tipo: "comum",
                                                cobrancaMensal: true,
                                                jurosAntecipados: false,
                                            })
                                        }
                                        className={`tab-btn ${sim.tipo === "comum" && !sim.jurosAntecipados ? "tab-btn-active" : ""}`}
                                        style={{ padding: "0.35rem 0.65rem", fontSize: "0.76rem" }}
                                    >
                                        <Banknote size={13} /> Juros Mensais
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() =>
                                            updateSim(sim.id, {
                                                tipo: "cartao",
                                                cobrancaMensal: true,
                                                jurosAntecipados: false,
                                            })
                                        }
                                        className={`tab-btn ${sim.tipo === "cartao" ? "tab-btn-active" : ""}`}
                                        style={{ padding: "0.35rem 0.65rem", fontSize: "0.76rem" }}
                                    >
                                        <CreditCard size={13} /> Cartão NIS
                                    </button>
                                </div>

                                <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
                                    {sim.salvo && (
                                        <span className="badge badge-success">
                                            <CheckCircle2 size={12} /> Salvo
                                        </span>
                                    )}
                                    <span className="badge badge-neutral mono">#{idx + 1}</span>
                                    <button
                                        type="button"
                                        onClick={() => openInForm(item)}
                                        className="btn btn-ghost btn-sm"
                                        title="Abrir esta simulação no formulário completo"
                                        style={{ padding: "0.3rem 0.55rem", fontSize: "0.75rem" }}
                                    >
                                        <ExternalLink size={13} /> Formulário
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => removeSim(sim.id)}
                                        className="btn btn-ghost btn-sm"
                                        aria-label="Remover simulação"
                                        style={{ color: "var(--danger)", padding: "0.35rem" }}
                                    >
                                        <Trash2 size={14} />
                                    </button>
                                </div>
                            </div>

                            <div className="grid-3">
                                <div className="form-group" style={{ marginBottom: 0 }}>
                                    <label className="label">Cliente</label>
                                    <input
                                        type="text"
                                        placeholder="Nome para salvar"
                                        value={sim.clienteNome}
                                        onChange={(e) => updateSim(sim.id, { clienteNome: e.target.value })}
                                        className="input"
                                    />
                                </div>
                                <div className="form-group" style={{ marginBottom: 0 }}>
                                    <label className="label">Valor Emprestado (R$)</label>
                                    <input
                                        type="text"
                                        inputMode="decimal"
                                        value={sim.valorRaw}
                                        onChange={(e) => updateSim(sim.id, { valorRaw: formatCurrencyInput(e.target.value) })}
                                        className="input mono"
                                    />
                                </div>
                                <div className="form-group" style={{ marginBottom: 0 }}>
                                    <label className="label">Data Início</label>
                                    <input
                                        type="date"
                                        value={sim.dataInicio}
                                        onChange={(e) => updateSim(sim.id, { dataInicio: e.target.value })}
                                        className="input mono"
                                    />
                                </div>
                            </div>

                            {sim.tipo === "cartao" ? (
                                <div className="grid-3">
                                    <div className="form-group" style={{ marginBottom: 0 }}>
                                        <label className="label">Retirada Mensal (R$)</label>
                                        <input
                                            type="text"
                                            inputMode="decimal"
                                            value={sim.retiradaRaw}
                                            onChange={(e) => updateSim(sim.id, { retiradaRaw: formatCurrencyInput(e.target.value) })}
                                            className="input mono"
                                        />
                                    </div>
                                    <div className="form-group" style={{ marginBottom: 0 }}>
                                        <label className="label">Meses (1–60)</label>
                                        <input
                                            type="number"
                                            min={1}
                                            max={60}
                                            value={sim.qtdMeses}
                                            onChange={(e) =>
                                                updateSim(sim.id, {
                                                    qtdMeses: Math.max(1, Math.min(60, Math.floor(Number(e.target.value) || 1))),
                                                })
                                            }
                                            className="input mono"
                                        />
                                    </div>
                                    <div className="form-group" style={{ marginBottom: 0 }}>
                                        <label className="label">NIS Final</label>
                                        <select
                                            value={sim.finalNis}
                                            onChange={(e) => updateSim(sim.id, { finalNis: Number(e.target.value) })}
                                            className="select mono"
                                        >
                                            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((n) => (
                                                <option key={n} value={n}>
                                                    Final {n} (Dia {getNisPayDay(n, nisCalendar)})
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                </div>
                            ) : (
                                <>
                                    <div className="grid-2">
                                        <div className="form-group" style={{ marginBottom: 0 }}>
                                            <label className="label">Taxa (% a.m. pró-rata dia)</label>
                                            <input
                                                type="number"
                                                step="0.01"
                                                min="0"
                                                value={sim.taxaMensal}
                                                onChange={(e) => updateSim(sim.id, { taxaMensal: e.target.value })}
                                                className="input mono"
                                            />
                                        </div>
                                        <div className="form-group" style={{ marginBottom: 0 }}>
                                            <label className="label">Vencimento</label>
                                            <input
                                                type="date"
                                                value={sim.dataFim}
                                                onChange={(e) => updateSim(sim.id, { dataFim: e.target.value })}
                                                className="input mono"
                                            />
                                        </div>
                                    </div>
                                    {!sim.jurosAntecipados && (
                                        <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem", fontSize: "0.82rem" }}>
                                            <label style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", cursor: "pointer" }}>
                                                <input
                                                    type="checkbox"
                                                    checked={sim.cobrancaMensal}
                                                    onChange={(e) =>
                                                        updateSim(sim.id, {
                                                            cobrancaMensal: e.target.checked,
                                                        })
                                                    }
                                                />
                                                Gerar parcelas mensais de juros (desmarcado = paga capital + juros no final)
                                            </label>
                                        </div>
                                    )}
                                </>
                            )}

                            {/* Modo Reverso + Detalhes Opcionais */}
                            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "0.65rem" }}>
                                <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                                    <Target size={14} style={{ color: "var(--accent)" }} />
                                    <span style={{ fontSize: "0.76rem", color: "var(--text-secondary)" }}>Quero lucrar (R$):</span>
                                    <input
                                        type="text"
                                        inputMode="decimal"
                                        placeholder="Ex: 500,00"
                                        value={sim.targetProfitRaw}
                                        onChange={(e) => updateSim(sim.id, { targetProfitRaw: formatCurrencyInput(e.target.value) })}
                                        className="input mono"
                                        style={{ width: 120, padding: "0.3rem 0.55rem", fontSize: "0.8rem" }}
                                    />
                                    <button
                                        type="button"
                                        onClick={() => applyTargetProfit(sim, item.days)}
                                        className="btn btn-secondary btn-sm"
                                        style={{ padding: "0.3rem 0.65rem", fontSize: "0.76rem" }}
                                    >
                                        Calcular {sim.tipo === "cartao" ? "Retirada" : "Taxa"}
                                    </button>
                                </div>

                                <button
                                    type="button"
                                    onClick={() => updateSim(sim.id, { showExtras: !sim.showExtras })}
                                    className="btn btn-ghost btn-sm"
                                    style={{ fontSize: "0.76rem" }}
                                >
                                    {sim.showExtras ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                                    {sim.showExtras ? "Ocultar extras" : "Telefone / Cheque / Obs"}
                                </button>
                            </div>

                            {sim.showExtras && (
                                <div className="grid-3">
                                    <div className="form-group" style={{ marginBottom: 0 }}>
                                        <label className="label">Telefone</label>
                                        <input
                                            type="tel"
                                            placeholder="(11) 99999-9999"
                                            value={sim.telefone}
                                            onChange={(e) => updateSim(sim.id, { telefone: formatPhoneBR(e.target.value) })}
                                            className="input mono"
                                        />
                                    </div>
                                    <div className="form-group" style={{ marginBottom: 0 }}>
                                        <label className="label">Cheque</label>
                                        <input
                                            type="text"
                                            placeholder="Opcional"
                                            value={sim.numeroCheque}
                                            onChange={(e) => updateSim(sim.id, { numeroCheque: e.target.value })}
                                            className="input mono"
                                        />
                                    </div>
                                    <div className="form-group" style={{ marginBottom: 0 }}>
                                        <label className="label">Observações</label>
                                        <input
                                            type="text"
                                            placeholder="Garantia, detalhe..."
                                            value={sim.observacoes}
                                            onChange={(e) => updateSim(sim.id, { observacoes: e.target.value })}
                                            className="input"
                                        />
                                    </div>
                                </div>
                            )}

                            {item.isLoss && (
                                <div
                                    className="card-subtle"
                                    style={{
                                        background: "var(--danger-soft)",
                                        borderColor: "var(--danger-border)",
                                        color: "var(--danger)",
                                        fontSize: "0.82rem",
                                        display: "flex",
                                        alignItems: "center",
                                        gap: "0.45rem",
                                    }}
                                >
                                    <AlertTriangle size={15} />
                                    {sim.tipo === "cartao"
                                        ? `Retorno total (${formatBRL(item.totalReceive)}) está abaixo do valor emprestado!`
                                        : `Juros antecipados (${formatBRL(item.profit)}) igualam ou superam o valor contratado!`}
                                </div>
                            )}

                            {/* Resultado + Salvar */}
                            <div
                                className="card-subtle"
                                style={{
                                    display: "flex",
                                    flexWrap: "wrap",
                                    alignItems: "center",
                                    justifyContent: "space-between",
                                    gap: "0.85rem",
                                }}
                            >
                                <div style={{ display: "flex", flexWrap: "wrap", gap: "1.15rem" }}>
                                    {item.isAntecipado && (
                                        <div>
                                            <div className="kpi-label">Entregue Líquido</div>
                                            <div className="mono text-info" style={{ fontWeight: 800, fontSize: "1.02rem" }}>
                                                {formatBRL(item.valorLiquidoEntregue)}
                                            </div>
                                        </div>
                                    )}
                                    <div>
                                        <div className="kpi-label">{item.isAntecipado ? "Devolver no Fim" : "Total a Receber"}</div>
                                        <div className="mono" style={{ fontWeight: 800, fontSize: "1.02rem" }}>
                                            {formatBRL(item.totalReceive)}
                                        </div>
                                    </div>
                                    <div>
                                        <div className="kpi-label">{item.isAntecipado ? "Lucro Retido" : "Lucro"}</div>
                                        <div className={`mono ${item.profit < 0 ? "text-danger" : "text-success"}`} style={{ fontWeight: 800, fontSize: "1.02rem" }}>
                                            {formatBRL(item.profit, { showSign: true })}
                                        </div>
                                    </div>
                                    <div>
                                        <div className="kpi-label">{sim.tipo === "cartao" ? "TIR Real / Prazo" : "Prazo / Taxa"}</div>
                                        <div className="mono text-secondary" style={{ fontWeight: 600, fontSize: "0.88rem" }}>
                                            {item.days}d ·{" "}
                                            {sim.tipo === "cartao"
                                                ? `${item.tirMensal.toFixed(2).replace(".", ",")}% TIR (${item.rateMonthly.toFixed(2).replace(".", ",")}% lin.)`
                                                : `${item.rateMonthly.toFixed(2).replace(".", ",")}% a.m.`}
                                        </div>
                                    </div>
                                </div>

                                <button
                                    type="button"
                                    disabled={!item.valid || sim.salvo || savingId === sim.id}
                                    onClick={() => void saveSingle(item)}
                                    className="btn btn-success btn-sm"
                                >
                                    <Save size={14} />
                                    {savingId === sim.id ? "Salvando..." : sim.salvo ? "Salvo" : "Salvar Contrato"}
                                </button>
                            </div>

                            {item.installments.length > 0 && (
                                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
                                    {item.installments.map((inst) => (
                                        <span key={`${inst.numero}-${inst.data_vencimento}`} className="badge badge-neutral mono">
                                            #{inst.numero} {formatDateBR(inst.data_vencimento)} · {formatBRL(inst.valor_juros)}
                                        </span>
                                    ))}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </Modal>
    );
}
