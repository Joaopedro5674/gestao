"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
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
} from "lucide-react";
import { useApp } from "@/context/AppContext";
import { useToast } from "./ToastProvider";
import Modal from "./ui/Modal";
import { addDaysYmd, formatDateBR, getTodayBRT } from "@/utils/dateBrt";
import {
    formatBRL,
    formatCurrencyInput,
    parseCurrencyInput,
    roundMoney,
} from "@/utils/formatters";
import {
    calcularCronogramaCartao,
    calcularFinanceiroCartao,
    calcularFinanceiroComum,
    gerarCronogramaParcelas,
} from "@/utils/loanEngine";

const STORAGE_KEY = "gestao_simulador_v3";

interface SimulationItem {
    id: string;
    tipo: "comum" | "cartao";
    clienteNome: string;
    valorRaw: string;
    taxaMensal: string;
    dataInicio: string;
    dataFim: string;
    cobrancaMensal: boolean;
    retiradaRaw: string;
    qtdMeses: number;
    finalNis: number;
    cartaoSenha: string;
    numeroCheque: string;
    observacoes: string;
    salvo: boolean;
}

function createDefaultSimulation(tipo: "comum" | "cartao" = "comum"): SimulationItem {
    const today = getTodayBRT();
    return {
        id: `sim-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        tipo,
        clienteNome: "",
        valorRaw: tipo === "cartao" ? "2.000,00" : "1.000,00",
        taxaMensal: "10",
        dataInicio: today,
        dataFim: addDaysYmd(today, 30),
        cobrancaMensal: tipo === "cartao",
        retiradaRaw: "450,00", // 6 x 450 = 2.700 -> +700 lucro (default lucrativo!)
        qtdMeses: 6,
        finalNis: 1,
        cartaoSenha: "",
        numeroCheque: "",
        observacoes: "",
        salvo: false,
    };
}

interface LoanCalculatorModalProps {
    isOpen: boolean;
    onClose: () => void;
}

/**
 * Shell leve: quando isOpen = false, não executa NENHUM cálculo nem acessa sessionStorage!
 */
export default function LoanCalculatorModal({ isOpen, onClose }: LoanCalculatorModalProps) {
    if (!isOpen) return null;
    return <LoanCalculatorContent onClose={onClose} />;
}

function LoanCalculatorContent({ onClose }: { onClose: () => void }) {
    const { nisCalendar, adicionarEmprestimo } = useApp();
    const { showToast } = useToast();

    const [sims, setSims] = useState<SimulationItem[]>(() => {
        try {
            const raw = sessionStorage.getItem(STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed) && parsed.length > 0) return parsed;
            }
        } catch {
            // ignore
        }
        return [createDefaultSimulation("comum")];
    });

    const [savingId, setSavingId] = useState<string | null>(null);
    const [savingAll, setSavingAll] = useState(false);
    const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Debounce na gravação do sessionStorage (evita JSON.stringify síncrono a cada tecla)
    useEffect(() => {
        if (persistTimerRef.current) clearTimeout(persistTimerRef.current);
        persistTimerRef.current = setTimeout(() => {
            try {
                sessionStorage.setItem(STORAGE_KEY, JSON.stringify(sims));
            } catch {
                // ignore
            }
        }, 300);

        return () => {
            if (persistTimerRef.current) clearTimeout(persistTimerRef.current);
        };
    }, [sims]);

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
        setSims([createDefaultSimulation("comum")]);
    };

    // Cálculo único memoizado usando loanEngine.ts (zero recálculo duplicado!)
    const computed = useMemo(() => {
        return sims.map((sim) => {
            const principal = parseCurrencyInput(sim.valorRaw);
            if (sim.tipo === "cartao") {
                const retirada = parseCurrencyInput(sim.retiradaRaw);
                const fin = calcularFinanceiroCartao(principal, retirada, sim.qtdMeses);
                const cron = calcularCronogramaCartao(sim.dataInicio, sim.finalNis, sim.qtdMeses, retirada, nisCalendar);
                return {
                    sim,
                    principal,
                    totalReceive: fin.total,
                    profit: fin.profit,
                    rateMonthly: fin.monthlyEquivalentRate,
                    days: cron.dias,
                    dataFim: cron.dataFim,
                    isLoss: fin.isLoss,
                    valid: principal > 0 && retirada > 0 && sim.qtdMeses >= 1,
                    installments: cron.installments,
                };
            }

            const rate = Math.max(0, parseFloat(sim.taxaMensal.replace(",", ".")) || 0);
            const fin = calcularFinanceiroComum(principal, rate, sim.dataInicio, sim.dataFim);
            const installments = sim.cobrancaMensal && fin.isValidDates
                ? gerarCronogramaParcelas({
                    tipo: "comum",
                    cobrancaMensal: true,
                    valorEmprestado: principal,
                    jurosMensal: rate,
                    dataInicio: sim.dataInicio,
                    dataFim: sim.dataFim,
                    nisCalendar,
                })
                : [];

            return {
                sim,
                principal,
                totalReceive: fin.totalReceive,
                profit: fin.totalInterest,
                rateMonthly: rate,
                days: fin.days,
                dataFim: sim.dataFim,
                isLoss: false,
                valid: principal > 0 && fin.isValidDates,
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
                valor_emprestado: item.principal,
                juros_mensal: item.rateMonthly,
                dias_contratados: item.days,
                juros_total_contratado: Math.max(0, item.profit),
                data_inicio: item.sim.dataInicio,
                data_fim: item.dataFim,
                status: "ativo",
                tipo: item.sim.tipo,
                cobranca_mensal: item.sim.tipo === "cartao" ? true : item.sim.cobrancaMensal,
                cartao_senha: item.sim.tipo === "cartao" ? item.sim.cartaoSenha || null : null,
                cartao_valor_retirada: item.sim.tipo === "cartao" ? parseCurrencyInput(item.sim.retiradaRaw) : null,
                cartao_final_nis: item.sim.tipo === "cartao" ? item.sim.finalNis : null,
                cartao_quantidade_meses: item.sim.tipo === "cartao" ? item.sim.qtdMeses : null,
                numero_cheque: item.sim.numeroCheque.trim() || null,
                observacoes: item.sim.observacoes.trim() || null,
            });
            setSims((prev) => prev.map((s) => (s.id === item.sim.id ? { ...s, salvo: true } : s)));
        } finally {
            setSavingId(null);
        }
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
                const mod = c.sim.tipo === "cartao" ? `Cartão (${c.sim.qtdMeses}m NIS ${c.sim.finalNis})` : `Comum (${c.rateMonthly}% a.m.)`;
                return [
                    `*${title}* (${mod})`,
                    `• Valor: ${formatBRL(c.principal)}`,
                    `• Período: ${formatDateBR(c.sim.dataInicio)} a ${formatDateBR(c.dataFim)} (${c.days}d)`,
                    `• Total: *${formatBRL(c.totalReceive)}* (Juros: ${formatBRL(c.profit)})`,
                ].join("\n");
            });

        if (lines.length === 0) return;
        const msg = `📊 *Simulação de Empréstimo*\n\n${lines.join("\n\n")}`;
        window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, "_blank", "noopener,noreferrer");
    };

    return (
        <Modal
            isOpen
            onClose={onClose}
            title="Simulador de Empréstimos"
            subtitle="Compare cenários em tempo real com o mesmo motor financeiro dos contratos."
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
                    <button type="button" onClick={onClose} className="btn btn-primary btn-sm">
                        Fechar
                    </button>
                </>
            }
        >
            <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
                {/* Barra de Ação */}
                <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "0.75rem" }}>
                    <div style={{ display: "flex", gap: "0.5rem" }}>
                        <button type="button" onClick={() => addSim("comum")} className="btn btn-secondary btn-sm">
                            <Plus size={14} /> + Comum
                        </button>
                        <button type="button" onClick={() => addSim("cartao")} className="btn btn-secondary btn-sm">
                            <Plus size={14} /> + Cartão NIS
                        </button>
                    </div>

                    {consolidated.count > 1 && (
                        <div style={{ display: "flex", gap: "0.65rem", flexWrap: "wrap", fontSize: "0.8rem" }}>
                            <span className="badge badge-neutral mono">Total Emp.: {formatBRL(consolidated.principal)}</span>
                            <span className="badge badge-success mono">Lucro Total: {formatBRL(consolidated.profit, { showSign: true })}</span>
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
                                        onClick={() => updateSim(sim.id, { tipo: "comum" })}
                                        className={`tab-btn ${sim.tipo === "comum" ? "tab-btn-active" : ""}`}
                                        style={{ padding: "0.35rem 0.7rem", fontSize: "0.78rem" }}
                                    >
                                        <Banknote size={14} /> Comum
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => updateSim(sim.id, { tipo: "cartao", cobrancaMensal: true })}
                                        className={`tab-btn ${sim.tipo === "cartao" ? "tab-btn-active" : ""}`}
                                        style={{ padding: "0.35rem 0.7rem", fontSize: "0.78rem" }}
                                    >
                                        <CreditCard size={14} /> Cartão NIS
                                    </button>
                                </div>

                                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                                    {sim.salvo && (
                                        <span className="badge badge-success">
                                            <CheckCircle2 size={12} /> Salvo
                                        </span>
                                    )}
                                    <span className="badge badge-neutral mono">#{idx + 1}</span>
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
                                        <label className="label">Meses</label>
                                        <input
                                            type="number"
                                            min={1}
                                            max={60}
                                            value={sim.qtdMeses}
                                            onChange={(e) => updateSim(sim.id, { qtdMeses: Math.max(1, Number(e.target.value) || 1) })}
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
                                                    Final {n} (Dia {nisCalendar[n] ?? 20})
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                </div>
                            ) : (
                                <div className="grid-3">
                                    <div className="form-group" style={{ marginBottom: 0 }}>
                                        <label className="label">Taxa (% a.m.)</label>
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
                                    <div style={{ display: "flex", alignItems: "flex-end", paddingBottom: "0.4rem" }}>
                                        <label style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", fontSize: "0.82rem", cursor: "pointer" }}>
                                            <input
                                                type="checkbox"
                                                checked={sim.cobrancaMensal}
                                                onChange={(e) => updateSim(sim.id, { cobrancaMensal: e.target.checked })}
                                            />
                                            Cobrança Mensal (Modelo 2)
                                        </label>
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
                                    Retorno total ({formatBRL(item.totalReceive)}) está abaixo do valor emprestado!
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
                                <div style={{ display: "flex", flexWrap: "wrap", gap: "1.25rem" }}>
                                    <div>
                                        <div className="kpi-label">Total a Receber</div>
                                        <div className="mono" style={{ fontWeight: 800, fontSize: "1.05rem" }}>
                                            {formatBRL(item.totalReceive)}
                                        </div>
                                    </div>
                                    <div>
                                        <div className="kpi-label">Lucro</div>
                                        <div className={`mono ${item.profit < 0 ? "text-danger" : "text-success"}`} style={{ fontWeight: 800, fontSize: "1.05rem" }}>
                                            {formatBRL(item.profit, { showSign: true })}
                                        </div>
                                    </div>
                                    <div>
                                        <div className="kpi-label">Prazo / Taxa</div>
                                        <div className="mono text-secondary" style={{ fontWeight: 600, fontSize: "0.9rem" }}>
                                            {item.days}d · {item.rateMonthly.toFixed(2).replace(".", ",")}% a.m.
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
