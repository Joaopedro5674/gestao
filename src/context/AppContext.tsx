"use client";

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "@/lib/supabaseClient";
import { authFetch } from "@/lib/authFetch";
import { useAuth } from "./AuthContext";
import { useToast } from "@/components/ToastProvider";
import {
    CapitalSummarySnapshot,
    Emprestimo,
    EmprestimoAmortizacao,
    EmprestimoMes,
    Imovel,
    ImovelGasto,
    ImovelPagamento,
} from "@/types";
import {
    DEFAULT_NIS_DAYS,
    calcularCronogramaCartao,
    calcularFinanceiroComum,
    gerarCronogramaParcelas,
} from "@/utils/loanEngine";
import { getNowBRT, getTodayBRT } from "@/utils/dateBrt";
import { roundMoney } from "@/utils/formatters";

export type SyncStatus = "idle" | "syncing" | "synced" | "error";

interface AppContextType {
    imoveis: Imovel[];
    imoveisPagamentos: ImovelPagamento[];
    imoveisGastos: ImovelGasto[];
    emprestimos: Emprestimo[];
    emprestimosMeses: EmprestimoMes[];
    emprestimosAmortizacoes: EmprestimoAmortizacao[];
    nisCalendar: Record<number, number>;
    capitalSummary: CapitalSummarySnapshot | null;
    capitalLoading: boolean;
    capitalError: string | null;
    loading: boolean;
    syncStatus: SyncStatus;
    lastSync: Date | null;
    hideValues: boolean;
    toggleHideValues: () => void;

    // Imóveis
    adicionarImovel: (imovel: Omit<Imovel, "id" | "created_at" | "user_id">) => Promise<void>;
    atualizarImovel: (id: string, updates: Partial<Imovel>) => Promise<void>;
    deletarImovel: (id: string) => Promise<void>;
    receberPagamento: (
        imovelId: string,
        dataOuMesRef: string,
        options?: { valor?: number; pagoEm?: string }
    ) => Promise<void>;
    desfazerPagamentoAluguel: (pagamentoId: string) => Promise<void>;
    excluirPagamentoAluguel: (pagamentoId: string) => Promise<void>;
    adicionarGasto: (gasto: Omit<ImovelGasto, "id" | "created_at" | "user_id">) => Promise<void>;
    atualizarGasto: (id: string, updates: Partial<Pick<ImovelGasto, "descricao" | "valor" | "categoria" | "mes_ref">>) => Promise<void>;
    deletarGasto: (id: string) => Promise<void>;

    // Empréstimos
    adicionarEmprestimo: (emprestimo: Omit<Emprestimo, "id" | "created_at" | "user_id">) => Promise<string>;
    atualizarEmprestimo: (id: string, updates: Partial<Emprestimo>) => Promise<void>;
    marcarEmprestimoPago: (id: string, paidDateIso?: string) => Promise<void>;
    desfazerPagamentoEmprestimo: (id: string) => Promise<void>;
    deletarEmprestimo: (id: string) => Promise<void>;
    pagarParcelaJuros: (parcelaId: string, paidDateIso?: string) => Promise<void>;
    desfazerParcelaJuros: (parcelaId: string) => Promise<void>;

    // Amortizações & Rolagem
    adicionarAmortizacao: (
        emprestimoId: string,
        valorAmortizado: number,
        dataAmortizacao: string,
        observacao?: string
    ) => Promise<void>;
    estornarAmortizacao: (amortizacaoId: string) => Promise<void>;
    renovarEmprestimo: (
        origemId: string,
        novoContrato: Omit<Emprestimo, "id" | "created_at" | "user_id">
    ) => Promise<string>;

    // NIS
    salvarCalendarioNis: (
        novoCalendario: Record<number, number>,
        recalcularAtivos?: boolean
    ) => Promise<number>;

    // Refresh
    refreshData: () => Promise<void>;
    refreshCapital: () => Promise<void>;
    setCapitalSummaryDirect: (summary: CapitalSummarySnapshot | null) => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const PRIVACY_STORAGE_KEY = "gestao_hide_values_v1";

function toPaidTimestampIso(input?: string): string {
    if (!input) return new Date().toISOString();
    if (/^\d{4}-\d{2}-\d{2}$/.test(input)) {
        return `${input}T12:00:00.000-03:00`;
    }
    return input;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
    const { user } = useAuth();
    const { showToast } = useToast();

    const [imoveis, setImoveis] = useState<Imovel[]>([]);
    const [imoveisPagamentos, setImoveisPagamentos] = useState<ImovelPagamento[]>([]);
    const [imoveisGastos, setImoveisGastos] = useState<ImovelGasto[]>([]);
    const [emprestimos, setEmprestimos] = useState<Emprestimo[]>([]);
    const [emprestimosMeses, setEmprestimosMeses] = useState<EmprestimoMes[]>([]);
    const [emprestimosAmortizacoes, setEmprestimosAmortizacoes] = useState<EmprestimoAmortizacao[]>([]);
    const [nisCalendar, setNisCalendar] = useState<Record<number, number>>(DEFAULT_NIS_DAYS);
    const [capitalSummary, setCapitalSummary] = useState<CapitalSummarySnapshot | null>(null);
    const [capitalLoading, setCapitalLoading] = useState(false);
    const [capitalError, setCapitalError] = useState<string | null>(null);

    const [loading, setLoading] = useState(true);
    const [syncStatus, setSyncStatus] = useState<SyncStatus>("idle");
    const [lastSync, setLastSync] = useState<Date | null>(null);
    const [hideValues, setHideValues] = useState(false);

    const hasLoadedOnceRef = useRef(false);
    const hasAutoGeneratedMonthRef = useRef<string | null>(null);
    const realtimeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const isFetchingRef = useRef(false);
    const pendingFetchRef = useRef<{ includeCapital: boolean; silent: boolean } | null>(null);
    const fetchSeqRef = useRef(0);

    useEffect(() => {
        try {
            const saved = localStorage.getItem(PRIVACY_STORAGE_KEY);
            if (saved === "true") setHideValues(true);
        } catch {
            // ignore storage errors
        }
    }, []);

    const toggleHideValues = useCallback(() => {
        setHideValues((prev) => {
            const next = !prev;
            try {
                localStorage.setItem(PRIVACY_STORAGE_KEY, String(next));
            } catch {
                // ignore
            }
            return next;
        });
    }, []);

    // Atalho global de privacidade: Shift + H (quando não estiver digitando em input/textarea)
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.key.toLowerCase() !== "h") return;
            const target = e.target as HTMLElement | null;
            if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
            if (target?.isContentEditable) return;
            e.preventDefault();
            toggleHideValues();
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [toggleHideValues]);

    const fetchCapital = useCallback(async () => {
        if (!user) {
            setCapitalSummary(null);
            setCapitalError(null);
            return;
        }
        setCapitalLoading(true);
        setCapitalError(null);
        try {
            const res = await authFetch("/api/capital/summary");
            if (res.ok) {
                const data = (await res.json()) as CapitalSummarySnapshot;
                setCapitalSummary(data);
            } else {
                const errJson = await res.json().catch(() => ({}));
                setCapitalError(errJson.error || `Erro HTTP ${res.status} ao sincronizar Capital.`);
            }
        } catch (err) {
            console.warn("Capital summary sync warning:", err);
            setCapitalError("Não foi possível atualizar o módulo Capital.");
        } finally {
            setCapitalLoading(false);
        }
    }, [user]);

    const setCapitalSummaryDirect = useCallback((summary: CapitalSummarySnapshot | null) => {
        setCapitalSummary(summary);
        setCapitalError(null);
    }, []);

    const fetchData = useCallback(
        async (options?: { includeCapital?: boolean; silent?: boolean }) => {
            if (!user) {
                fetchSeqRef.current += 1;
                setImoveis([]);
                setImoveisPagamentos([]);
                setImoveisGastos([]);
                setEmprestimos([]);
                setEmprestimosMeses([]);
                setEmprestimosAmortizacoes([]);
                setCapitalSummary(null);
                setCapitalError(null);
                setLoading(false);
                hasLoadedOnceRef.current = false;
                hasAutoGeneratedMonthRef.current = null;
                return;
            }

            // CORRIGIDO P0: enfileira em vez de descartar chamadas concorrentes!
            if (isFetchingRef.current) {
                pendingFetchRef.current = {
                    includeCapital: Boolean(
                        pendingFetchRef.current?.includeCapital || options?.includeCapital !== false
                    ),
                    silent: Boolean(pendingFetchRef.current?.silent && options?.silent),
                };
                return;
            }

            isFetchingRef.current = true;
            const seq = ++fetchSeqRef.current;

            if (!hasLoadedOnceRef.current) {
                setLoading(true);
            }
            if (!options?.silent) {
                setSyncStatus("syncing");
            }

            try {
                const [imoveisRes, pagamentosRes, gastosRes, emprestimosRes, mesesRes, nisRes, amortsRes] =
                    await Promise.all([
                        supabase.from("imoveis").select("*").eq("user_id", user.id).order("created_at", { ascending: false }),
                        supabase.from("imoveis_pagamentos").select("*").eq("user_id", user.id).order("mes_referencia", { ascending: false }),
                        supabase.from("imoveis_gastos").select("*").eq("user_id", user.id).order("created_at", { ascending: false }),
                        supabase.from("emprestimos").select("*").eq("user_id", user.id).order("created_at", { ascending: false }),
                        supabase.from("emprestimo_meses").select("*").eq("user_id", user.id).order("mes_referencia", { ascending: true }),
                        supabase.from("calendario_nis").select("final_nis, dia_pagamento"),
                        supabase.from("emprestimo_amortizacoes").select("*").eq("user_id", user.id).order("data_amortizacao", { ascending: true }),
                    ]);

                if (seq !== fetchSeqRef.current) return;

                if (imoveisRes.error) throw imoveisRes.error;
                if (pagamentosRes.error) throw pagamentosRes.error;
                if (gastosRes.error) throw gastosRes.error;
                if (emprestimosRes.error) throw emprestimosRes.error;
                if (mesesRes.error) throw mesesRes.error;
                if (nisRes.error) console.warn("NIS fetch warning:", nisRes.error.message);

                const loadedImoveis = (imoveisRes.data || []) as Imovel[];
                let loadedPagamentos = (pagamentosRes.data || []) as ImovelPagamento[];

                // Auto-geração idempotente uma única vez por mês/sessão usando upsert (sem loop de Realtime!)
                const currentYm = getNowBRT().yearMonth;
                if (hasAutoGeneratedMonthRef.current !== currentYm) {
                    hasAutoGeneratedMonthRef.current = currentYm;
                    const existingCurrentIds = new Set(
                        loadedPagamentos
                            .filter((p) => p.mes_referencia.slice(0, 7) === currentYm)
                            .map((p) => p.imovel_id)
                    );

                    const missingForCurrentMonth = loadedImoveis
                        .filter((im) => {
                            if (!im.ativo || existingCurrentIds.has(im.id)) return false;
                            if (im.data_inicio_contrato && im.data_inicio_contrato.slice(0, 7) > currentYm) {
                                return false;
                            }
                            return true;
                        })
                        .map((im) => ({
                            imovel_id: im.id,
                            user_id: user.id,
                            mes_referencia: currentYm,
                            status: "pendente" as const,
                            valor: 0,
                        }));

                    if (missingForCurrentMonth.length > 0) {
                        const { data: createdRows } = await supabase
                            .from("imoveis_pagamentos")
                            .upsert(missingForCurrentMonth, {
                                onConflict: "imovel_id,mes_referencia",
                                ignoreDuplicates: true,
                            })
                            .select("*");
                        if (createdRows && createdRows.length > 0) {
                            const createdIds = new Set(createdRows.map((r) => r.id));
                            loadedPagamentos = [
                                ...(createdRows as ImovelPagamento[]),
                                ...loadedPagamentos.filter((p) => !createdIds.has(p.id)),
                            ];
                        }
                    }
                }

                const nextNis: Record<number, number> = { ...DEFAULT_NIS_DAYS };
                for (const row of nisRes.data || []) {
                    nextNis[Number(row.final_nis)] = Number(row.dia_pagamento);
                }

                setImoveis(loadedImoveis);
                setImoveisPagamentos(loadedPagamentos);
                setImoveisGastos((gastosRes.data || []) as ImovelGasto[]);
                setEmprestimos((emprestimosRes.data || []) as Emprestimo[]);
                setEmprestimosMeses((mesesRes.data || []) as EmprestimoMes[]);
                setEmprestimosAmortizacoes(
                    amortsRes.error ? [] : ((amortsRes.data || []) as EmprestimoAmortizacao[])
                );
                setNisCalendar(nextNis);

                hasLoadedOnceRef.current = true;
                setLastSync(new Date());
                setSyncStatus("synced");

                if (options?.includeCapital !== false) {
                    void fetchCapital();
                }
            } catch (err) {
                console.error("Erro ao sincronizar dados:", err);
                setSyncStatus("error");
            } finally {
                setLoading(false);
                isFetchingRef.current = false;
                if (pendingFetchRef.current) {
                    const queued = pendingFetchRef.current;
                    pendingFetchRef.current = null;
                    void fetchData(queued);
                }
            }
        },
        [user, fetchCapital]
    );

    const scheduleRealtimeRefresh = useCallback((includeCapital = false) => {
        if (realtimeTimerRef.current) clearTimeout(realtimeTimerRef.current);
        realtimeTimerRef.current = setTimeout(() => {
            void fetchData({ includeCapital, silent: true });
        }, 500);
    }, [fetchData]);

    useEffect(() => {
        if (!user) {
            void fetchData();
            return;
        }

        void fetchData({ includeCapital: true });

        const filter = `user_id=eq.${user.id}`;
        const channel = supabase
            .channel(`gestao-realtime-${user.id}`)
            .on("postgres_changes", { event: "*", schema: "public", table: "imoveis", filter }, () => scheduleRealtimeRefresh(false))
            .on("postgres_changes", { event: "*", schema: "public", table: "imoveis_pagamentos", filter }, () => scheduleRealtimeRefresh(false))
            .on("postgres_changes", { event: "*", schema: "public", table: "imoveis_gastos", filter }, () => scheduleRealtimeRefresh(false))
            .on("postgres_changes", { event: "*", schema: "public", table: "emprestimos", filter }, () => scheduleRealtimeRefresh(false))
            .on("postgres_changes", { event: "*", schema: "public", table: "emprestimo_meses", filter }, () => scheduleRealtimeRefresh(false))
            .on("postgres_changes", { event: "*", schema: "public", table: "emprestimo_amortizacoes", filter }, () => scheduleRealtimeRefresh(false))
            .on("postgres_changes", { event: "*", schema: "public", table: "investment_lots", filter }, () => scheduleRealtimeRefresh(true))
            .on("postgres_changes", { event: "*", schema: "public", table: "calendario_nis" }, () => scheduleRealtimeRefresh(false))
            .subscribe();

        return () => {
            if (realtimeTimerRef.current) clearTimeout(realtimeTimerRef.current);
            supabase.removeChannel(channel);
        };
    }, [user, fetchData, scheduleRealtimeRefresh]);

    // --- IMÓVEIS ---

    const adicionarImovel = async (imovel: Omit<Imovel, "id" | "created_at" | "user_id">) => {
        if (!user) throw new Error("Usuário não autenticado.");
        setSyncStatus("syncing");
        try {
            const payload = {
                nome: imovel.nome.trim(),
                valor_aluguel: roundMoney(Number(imovel.valor_aluguel)),
                ativo: imovel.ativo ?? true,
                dia_pagamento: Math.min(31, Math.max(1, Math.floor(Number(imovel.dia_pagamento) || 10))),
                endereco: imovel.endereco?.trim() || null,
                telefone: imovel.telefone?.trim() || null,
                cliente_nome: imovel.cliente_nome?.trim() || null,
                data_inicio_contrato: imovel.data_inicio_contrato || null,
                data_fim_contrato: imovel.data_fim_contrato || null,
                observacoes: imovel.observacoes?.trim() || null,
                valor_mercado: imovel.valor_mercado ? roundMoney(Number(imovel.valor_mercado)) : null,
                indice_reajuste: imovel.indice_reajuste || "IPCA",
                multa_atraso_pct: roundMoney(Number(imovel.multa_atraso_pct || 0)),
                juros_mora_dia_pct: Number(imovel.juros_mora_dia_pct || 0),
                user_id: user.id,
            };

            let { error } = await supabase.from("imoveis").insert(payload);
            if (error && /column .* does not exist/i.test(error.message)) {
                const legacyPayload = {
                    nome: payload.nome,
                    valor_aluguel: payload.valor_aluguel,
                    ativo: payload.ativo,
                    dia_pagamento: payload.dia_pagamento,
                    endereco: payload.endereco,
                    telefone: payload.telefone,
                    cliente_nome: payload.cliente_nome,
                    user_id: payload.user_id,
                };
                const retry = await supabase.from("imoveis").insert(legacyPayload);
                error = retry.error;
            }
            if (error) throw error;

            hasAutoGeneratedMonthRef.current = null;
            showToast("Imóvel cadastrado com sucesso!", "success");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao cadastrar imóvel.", "error");
            throw err;
        }
    };

    const atualizarImovel = async (id: string, updates: Partial<Imovel>) => {
        if (!user) throw new Error("Usuário não autenticado.");
        setSyncStatus("syncing");
        try {
            let { error } = await supabase
                .from("imoveis")
                .update(updates)
                .eq("id", id)
                .eq("user_id", user.id);

            if (error && /column .* does not exist/i.test(error.message)) {
                const legacyUpdates = { ...updates };
                delete legacyUpdates.data_inicio_contrato;
                delete legacyUpdates.data_fim_contrato;
                delete legacyUpdates.observacoes;
                delete legacyUpdates.valor_mercado;
                delete legacyUpdates.indice_reajuste;
                delete legacyUpdates.multa_atraso_pct;
                delete legacyUpdates.juros_mora_dia_pct;
                const retry = await supabase
                    .from("imoveis")
                    .update(legacyUpdates)
                    .eq("id", id)
                    .eq("user_id", user.id);
                error = retry.error;
            }
            if (error) throw error;

            // Se desativou o imóvel, limpa a cobrança pendente zerada do mês corrente para não poluir Calendário/Planilha
            if (updates.ativo === false) {
                const currentYm = getNowBRT().yearMonth;
                await supabase
                    .from("imoveis_pagamentos")
                    .delete()
                    .eq("imovel_id", id)
                    .eq("user_id", user.id)
                    .eq("mes_referencia", currentYm)
                    .eq("status", "pendente")
                    .eq("valor", 0);
            }

            showToast("Imóvel atualizado!", "success");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao atualizar imóvel.", "error");
            throw err;
        }
    };

    const deletarImovel = async (id: string) => {
        if (!user) throw new Error("Usuário não autenticado.");
        setSyncStatus("syncing");
        try {
            const expDel = await supabase.from("imoveis_gastos").delete().eq("imovel_id", id).eq("user_id", user.id);
            if (expDel.error) throw expDel.error;
            const payDel = await supabase.from("imoveis_pagamentos").delete().eq("imovel_id", id).eq("user_id", user.id);
            if (payDel.error) throw payDel.error;
            const propDel = await supabase.from("imoveis").delete().eq("id", id).eq("user_id", user.id);
            if (propDel.error) throw propDel.error;

            showToast("Imóvel excluído.", "info");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao excluir imóvel.", "error");
            throw err;
        }
    };

    const receberPagamento = async (
        imovelId: string,
        dataOuMesRef: string,
        options?: { valor?: number; pagoEm?: string }
    ) => {
        if (!user) throw new Error("Usuário não autenticado.");
        setSyncStatus("syncing");
        try {
            const mesRef = dataOuMesRef.slice(0, 7);
            const imovel = imoveis.find((i) => i.id === imovelId);
            const valorFinal = roundMoney(
                options?.valor !== undefined && Number.isFinite(options.valor) && options.valor > 0
                    ? options.valor
                    : Number(imovel?.valor_aluguel || 0)
            );
            const paidIso = toPaidTimestampIso(options?.pagoEm);

            // Consulta direta no banco para evitar duplicata por estado local defasado
            const { data: existing } = await supabase
                .from("imoveis_pagamentos")
                .select("id")
                .eq("imovel_id", imovelId)
                .eq("user_id", user.id)
                .eq("mes_referencia", mesRef)
                .maybeSingle();

            if (existing?.id) {
                const { error } = await supabase
                    .from("imoveis_pagamentos")
                    .update({ status: "pago", pago_em: paidIso, valor: valorFinal })
                    .eq("id", existing.id)
                    .eq("user_id", user.id);
                if (error) throw error;
            } else {
                const { error } = await supabase.from("imoveis_pagamentos").insert({
                    imovel_id: imovelId,
                    user_id: user.id,
                    mes_referencia: mesRef,
                    status: "pago",
                    pago_em: paidIso,
                    valor: valorFinal,
                });
                if (error) throw error;
            }

            showToast("Pagamento de aluguel confirmado!", "success");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao confirmar recebimento.", "error");
            throw err;
        }
    };

    const desfazerPagamentoAluguel = async (pagamentoId: string) => {
        if (!user) throw new Error("Usuário não autenticado.");
        setSyncStatus("syncing");
        try {
            const { error } = await supabase
                .from("imoveis_pagamentos")
                .update({ status: "pendente", pago_em: null, valor: 0 })
                .eq("id", pagamentoId)
                .eq("user_id", user.id);
            if (error) throw error;

            showToast("Recebimento estornado para pendente.", "info");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao estornar pagamento.", "error");
            throw err;
        }
    };

    const excluirPagamentoAluguel = async (pagamentoId: string) => {
        if (!user) throw new Error("Usuário não autenticado.");
        setSyncStatus("syncing");
        try {
            const { error } = await supabase
                .from("imoveis_pagamentos")
                .delete()
                .eq("id", pagamentoId)
                .eq("user_id", user.id);
            if (error) throw error;

            showToast("Competência removida do histórico.", "info");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao excluir competência.", "error");
            throw err;
        }
    };

    const adicionarGasto = async (gasto: Omit<ImovelGasto, "id" | "created_at" | "user_id">) => {
        if (!user) throw new Error("Usuário não autenticado.");
        setSyncStatus("syncing");
        try {
            const cleanMes = gasto.mes_ref.length === 7 ? `${gasto.mes_ref}-01` : gasto.mes_ref.slice(0, 10);
            const payload = {
                imovel_id: gasto.imovel_id,
                mes_ref: cleanMes,
                descricao: gasto.descricao.trim(),
                valor: roundMoney(Number(gasto.valor)),
                categoria: gasto.categoria || "Manutenção",
                user_id: user.id,
            };

            let { error } = await supabase.from("imoveis_gastos").insert(payload);
            if (error && /categoria/i.test(error.message)) {
                const retry = await supabase.from("imoveis_gastos").insert({
                    imovel_id: payload.imovel_id,
                    mes_ref: payload.mes_ref,
                    descricao: payload.descricao,
                    valor: payload.valor,
                    user_id: payload.user_id,
                });
                error = retry.error;
            }
            if (error) throw error;

            showToast("Despesa registrada!", "success");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao registrar despesa.", "error");
            throw err;
        }
    };

    const atualizarGasto = async (
        id: string,
        updates: Partial<Pick<ImovelGasto, "descricao" | "valor" | "categoria" | "mes_ref">>
    ) => {
        if (!user) throw new Error("Usuário não autenticado.");
        setSyncStatus("syncing");
        try {
            const normalized: Partial<Pick<ImovelGasto, "descricao" | "valor" | "categoria" | "mes_ref">> = {};
            if (updates.descricao !== undefined) normalized.descricao = updates.descricao.trim();
            if (updates.valor !== undefined) normalized.valor = roundMoney(Number(updates.valor));
            if (updates.categoria !== undefined) normalized.categoria = updates.categoria || "Manutenção";
            if (updates.mes_ref !== undefined) {
                normalized.mes_ref =
                    updates.mes_ref.length === 7 ? `${updates.mes_ref}-01` : updates.mes_ref.slice(0, 10);
            }

            let { error } = await supabase
                .from("imoveis_gastos")
                .update(normalized)
                .eq("id", id)
                .eq("user_id", user.id);

            if (error && /categoria/i.test(error.message)) {
                const legacy = { ...normalized };
                delete legacy.categoria;
                const retry = await supabase
                    .from("imoveis_gastos")
                    .update(legacy)
                    .eq("id", id)
                    .eq("user_id", user.id);
                error = retry.error;
            }
            if (error) throw error;

            showToast("Despesa atualizada!", "success");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao atualizar despesa.", "error");
            throw err;
        }
    };

    const deletarGasto = async (id: string) => {
        if (!user) throw new Error("Usuário não autenticado.");
        setSyncStatus("syncing");
        try {
            const { error } = await supabase
                .from("imoveis_gastos")
                .delete()
                .eq("id", id)
                .eq("user_id", user.id);
            if (error) throw error;

            showToast("Despesa removida.", "info");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao remover despesa.", "error");
            throw err;
        }
    };

    // --- EMPRÉSTIMOS ---

    const insertInstallmentsWithFallback = async (
        rows: Array<{
            emprestimo_id: string;
            user_id: string;
            mes_referencia: string;
            data_vencimento: string;
            valor_juros: number;
            pago: boolean;
        }>
    ) => {
        if (rows.length === 0) return;
        let { error } = await supabase.from("emprestimo_meses").insert(rows);
        if (error && /data_vencimento/i.test(error.message)) {
            const legacyRows = rows.map((row) => ({
                emprestimo_id: row.emprestimo_id,
                user_id: row.user_id,
                mes_referencia: row.mes_referencia,
                valor_juros: row.valor_juros,
                pago: row.pago,
            }));
            const retry = await supabase.from("emprestimo_meses").insert(legacyRows);
            error = retry.error;
        }
        if (error) throw error;
    };

    const adicionarEmprestimo = async (
        emprestimo: Omit<Emprestimo, "id" | "created_at" | "user_id">
    ): Promise<string> => {
        if (!user) throw new Error("Usuário não autenticado.");
        setSyncStatus("syncing");
        try {
            const tipo = emprestimo.tipo || "comum";
            const jurosAntecipados = tipo === "comum" && !emprestimo.cobranca_mensal ? Boolean(emprestimo.juros_antecipados) : false;
            const cobrancaMensal = tipo === "cartao" ? true : jurosAntecipados ? false : Boolean(emprestimo.cobranca_mensal);

            const payload = {
                user_id: user.id,
                cliente_nome: emprestimo.cliente_nome.trim(),
                valor_emprestado: roundMoney(Number(emprestimo.valor_emprestado)),
                juros_mensal: Number(Math.max(0, Number(emprestimo.juros_mensal) || 0).toFixed(6)),
                dias_contratados: Math.max(1, Math.floor(Number(emprestimo.dias_contratados) || 30)),
                juros_total_contratado: roundMoney(Number(emprestimo.juros_total_contratado)),
                data_inicio: emprestimo.data_inicio,
                data_fim: emprestimo.data_fim,
                status: emprestimo.status || "ativo",
                telefone: emprestimo.telefone || null,
                cobranca_mensal: cobrancaMensal,
                juros_antecipados: jurosAntecipados,
                multa_atraso_pct: roundMoney(Number(emprestimo.multa_atraso_pct || 0)),
                juros_mora_dia_pct: Number(emprestimo.juros_mora_dia_pct || 0),
                contrato_origem_id: emprestimo.contrato_origem_id || null,
                tipo,
                cartao_senha: tipo === "cartao" ? emprestimo.cartao_senha || null : null,
                cartao_valor_retirada: tipo === "cartao" ? roundMoney(Number(emprestimo.cartao_valor_retirada || 0)) : null,
                cartao_final_nis: tipo === "cartao" ? Number(emprestimo.cartao_final_nis ?? 1) : null,
                cartao_quantidade_meses: tipo === "cartao" ? Number(emprestimo.cartao_quantidade_meses ?? 1) : null,
                numero_cheque: emprestimo.numero_cheque?.trim() || null,
                observacoes: emprestimo.observacoes?.trim() || null,
            };

            let { data: created, error } = await supabase
                .from("emprestimos")
                .insert(payload)
                .select("*")
                .single();

            if (error && /column .* does not exist/i.test(error.message)) {
                const legacyPayload = { ...payload } as Record<string, unknown>;
                delete legacyPayload.juros_antecipados;
                delete legacyPayload.multa_atraso_pct;
                delete legacyPayload.juros_mora_dia_pct;
                delete legacyPayload.contrato_origem_id;
                const retry = await supabase.from("emprestimos").insert(legacyPayload).select("*").single();
                created = retry.data;
                error = retry.error;
            }

            if (error || !created) throw error || new Error("Falha ao criar empréstimo.");

            if (cobrancaMensal) {
                const schedule = gerarCronogramaParcelas({
                    tipo,
                    cobrancaMensal,
                    jurosAntecipados,
                    valorEmprestado: payload.valor_emprestado,
                    jurosMensal: payload.juros_mensal,
                    dataInicio: payload.data_inicio,
                    dataFim: payload.data_fim,
                    cartaoFinalNis: payload.cartao_final_nis ?? undefined,
                    cartaoQuantidadeMeses: payload.cartao_quantidade_meses ?? undefined,
                    cartaoValorRetirada: payload.cartao_valor_retirada ?? undefined,
                    nisCalendar,
                });

                try {
                    await insertInstallmentsWithFallback(
                        schedule.map((inst) => ({
                            emprestimo_id: created.id,
                            user_id: user.id,
                            mes_referencia: inst.mes_referencia,
                            data_vencimento: inst.data_vencimento,
                            valor_juros: inst.valor_juros,
                            pago: false,
                        }))
                    );
                } catch (instErr) {
                    // Rollback do contrato recém-criado para não deixar empréstimo órfão sem parcelas
                    await supabase.from("emprestimos").delete().eq("id", created.id).eq("user_id", user.id);
                    throw instErr;
                }
            }

            showToast("Empréstimo registrado com sucesso!", "success");
            await fetchData({ includeCapital: false });
            return created.id as string;
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao registrar empréstimo.", "error");
            throw err;
        }
    };

    const atualizarEmprestimo = async (id: string, updates: Partial<Emprestimo>) => {
        if (!user) throw new Error("Usuário não autenticado.");
        setSyncStatus("syncing");
        try {
            const existing = emprestimos.find((e) => e.id === id);

            const sanitizedUpdates: Partial<Emprestimo> = { ...updates };
            if (sanitizedUpdates.juros_mensal !== undefined) {
                sanitizedUpdates.juros_mensal = Number(Math.max(0, Number(sanitizedUpdates.juros_mensal) || 0).toFixed(6));
            }
            if ("multa_atraso_pct" in sanitizedUpdates) {
                sanitizedUpdates.multa_atraso_pct = roundMoney(Math.max(0, Number(sanitizedUpdates.multa_atraso_pct || 0)));
            }
            if ("juros_mora_dia_pct" in sanitizedUpdates) {
                sanitizedUpdates.juros_mora_dia_pct = Number(Math.max(0, Number(sanitizedUpdates.juros_mora_dia_pct || 0)).toFixed(4));
            }

            let { error } = await supabase
                .from("emprestimos")
                .update(sanitizedUpdates)
                .eq("id", id)
                .eq("user_id", user.id);

            if (error && /column .* does not exist/i.test(error.message)) {
                const legacyUpdates = { ...sanitizedUpdates } as Record<string, unknown>;
                delete legacyUpdates.juros_antecipados;
                delete legacyUpdates.multa_atraso_pct;
                delete legacyUpdates.juros_mora_dia_pct;
                delete legacyUpdates.contrato_origem_id;
                const retry = await supabase
                    .from("emprestimos")
                    .update(legacyUpdates)
                    .eq("id", id)
                    .eq("user_id", user.id);
                error = retry.error;
            }

            if (error) throw error;

            // CORRIGIDO P0: diff real de valores (editar nome/telefone/obs NUNCA mais recria parcelas!)
            if (existing && existing.status === "ativo") {
                const merged: Emprestimo = { ...existing, ...updates };
                const tipo = merged.tipo || "comum";
                const jurosAntecipados = tipo === "comum" && !merged.cobranca_mensal ? Boolean(merged.juros_antecipados) : false;
                const cobrancaMensal = tipo === "cartao" ? true : jurosAntecipados ? false : Boolean(merged.cobranca_mensal);

                const financialChanged =
                    (updates.tipo !== undefined && updates.tipo !== (existing.tipo || "comum")) ||
                    (updates.valor_emprestado !== undefined && roundMoney(Number(updates.valor_emprestado)) !== roundMoney(Number(existing.valor_emprestado))) ||
                    (updates.juros_mensal !== undefined && Number(Number(updates.juros_mensal).toFixed(6)) !== Number(Number(existing.juros_mensal).toFixed(6))) ||
                    (updates.data_inicio !== undefined && updates.data_inicio.slice(0, 10) !== existing.data_inicio.slice(0, 10)) ||
                    (updates.data_fim !== undefined && updates.data_fim.slice(0, 10) !== existing.data_fim.slice(0, 10)) ||
                    (updates.cobranca_mensal !== undefined && Boolean(updates.cobranca_mensal) !== Boolean(existing.cobranca_mensal)) ||
                    (updates.juros_antecipados !== undefined && Boolean(updates.juros_antecipados) !== Boolean(existing.juros_antecipados)) ||
                    (updates.cartao_valor_retirada !== undefined && Number(updates.cartao_valor_retirada || 0) !== Number(existing.cartao_valor_retirada || 0)) ||
                    (updates.cartao_final_nis !== undefined && Number(updates.cartao_final_nis ?? 1) !== Number(existing.cartao_final_nis ?? 1)) ||
                    (updates.cartao_quantidade_meses !== undefined && Number(updates.cartao_quantidade_meses ?? 1) !== Number(existing.cartao_quantidade_meses ?? 1));

                if (financialChanged) {
                    const currentMonths = emprestimosMeses.filter((m) => m.emprestimo_id === id);
                    const paidMonths = currentMonths.filter((m) => m.pago);
                    const paidMesRefs = new Set(paidMonths.map((m) => m.mes_referencia.slice(0, 7)));

                    const { error: delErr } = await supabase
                        .from("emprestimo_meses")
                        .delete()
                        .eq("emprestimo_id", id)
                        .eq("user_id", user.id)
                        .eq("pago", false);
                    if (delErr) throw delErr;

                    if (cobrancaMensal) {
                        // Desconta eventuais amortizações já feitas no principal base das parcelas futuras
                        const loanAmorts = emprestimosAmortizacoes.filter((a) => a.emprestimo_id === id);
                        const totalAmort = roundMoney(loanAmorts.reduce((acc, a) => acc + Number(a.valor_amortizado || 0), 0));
                        const basePrincipal =
                            tipo === "cartao"
                                ? Number(merged.valor_emprestado)
                                : Math.max(0, roundMoney(Number(merged.valor_emprestado) - totalAmort));

                        const newSchedule = gerarCronogramaParcelas({
                            tipo,
                            cobrancaMensal,
                            jurosAntecipados,
                            valorEmprestado: basePrincipal,
                            jurosMensal: Number(merged.juros_mensal),
                            dataInicio: merged.data_inicio,
                            dataFim: merged.data_fim,
                            cartaoFinalNis: merged.cartao_final_nis ?? undefined,
                            cartaoQuantidadeMeses: merged.cartao_quantidade_meses ?? undefined,
                            cartaoValorRetirada: merged.cartao_valor_retirada ?? undefined,
                            nisCalendar,
                        }).filter((inst) => !paidMesRefs.has(inst.mes_referencia));

                        await insertInstallmentsWithFallback(
                            newSchedule.map((inst) => ({
                                emprestimo_id: id,
                                user_id: user.id,
                                mes_referencia: inst.mes_referencia,
                                data_vencimento: inst.data_vencimento,
                                valor_juros: inst.valor_juros,
                                pago: false,
                            }))
                        );
                    }
                }
            }

            showToast("Empréstimo atualizado!", "success");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao atualizar empréstimo.", "error");
            throw err;
        }
    };

    const marcarEmprestimoPago = async (id: string, paidDateIso?: string) => {
        if (!user) throw new Error("Usuário não autenticado.");
        setSyncStatus("syncing");
        try {
            const paidIso = toPaidTimestampIso(paidDateIso);
            const { error } = await supabase
                .from("emprestimos")
                .update({ status: "pago", data_pagamento: paidIso })
                .eq("id", id)
                .eq("user_id", user.id);
            if (error) throw error;

            let { error: mErr } = await supabase
                .from("emprestimo_meses")
                .update({ pago: true, pago_em: paidIso, auto_quitado: true })
                .eq("emprestimo_id", id)
                .eq("user_id", user.id)
                .eq("pago", false);

            if (mErr && /auto_quitado/i.test(mErr.message)) {
                const retry = await supabase
                    .from("emprestimo_meses")
                    .update({ pago: true, pago_em: paidIso })
                    .eq("emprestimo_id", id)
                    .eq("user_id", user.id)
                    .eq("pago", false);
                mErr = retry.error;
            }
            if (mErr) throw mErr;

            showToast("Empréstimo quitado com sucesso!", "success");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao finalizar empréstimo.", "error");
            throw err;
        }
    };

    const desfazerPagamentoEmprestimo = async (id: string) => {
        if (!user) throw new Error("Usuário não autenticado.");
        setSyncStatus("syncing");
        try {
            const existing = emprestimos.find((e) => e.id === id);

            const { error } = await supabase
                .from("emprestimos")
                .update({ status: "ativo", data_pagamento: null })
                .eq("id", id)
                .eq("user_id", user.id);
            if (error) throw error;

            // CORRIGIDO P0: reverte parcelas que foram auto-quitadas no fechamento (por auto_quitado=true OU mesmo timestamp)
            const autoRev = await supabase
                .from("emprestimo_meses")
                .update({ pago: false, pago_em: null, auto_quitado: false })
                .eq("emprestimo_id", id)
                .eq("user_id", user.id)
                .eq("auto_quitado", true);

            if (autoRev.error && /auto_quitado/i.test(autoRev.error.message) && existing?.data_pagamento) {
                await supabase
                    .from("emprestimo_meses")
                    .update({ pago: false, pago_em: null })
                    .eq("emprestimo_id", id)
                    .eq("user_id", user.id)
                    .eq("pago_em", existing.data_pagamento);
            }

            showToast("Empréstimo reaberto como ativo.", "info");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao reabrir empréstimo.", "error");
            throw err;
        }
    };

    const deletarEmprestimo = async (id: string) => {
        if (!user) throw new Error("Usuário não autenticado.");
        setSyncStatus("syncing");
        try {
            await supabase.from("emprestimo_amortizacoes").delete().eq("emprestimo_id", id).eq("user_id", user.id);

            const mDel = await supabase.from("emprestimo_meses").delete().eq("emprestimo_id", id).eq("user_id", user.id);
            if (mDel.error) throw mDel.error;

            const lDel = await supabase.from("emprestimos").delete().eq("id", id).eq("user_id", user.id);
            if (lDel.error) throw lDel.error;

            showToast("Empréstimo excluído.", "info");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao excluir empréstimo.", "error");
            throw err;
        }
    };

    const pagarParcelaJuros = async (parcelaId: string, paidDateIso?: string) => {
        if (!user) throw new Error("Usuário não autenticado.");
        const parcel = emprestimosMeses.find((m) => m.id === parcelaId);
        const parentLoan = parcel ? emprestimos.find((e) => e.id === parcel.emprestimo_id) : null;
        if (parentLoan?.status === "pago") {
            showToast("Reabra o contrato antes de alterar parcelas.", "warning");
            return;
        }

        setSyncStatus("syncing");
        try {
            const { error } = await supabase
                .from("emprestimo_meses")
                .update({ pago: true, pago_em: toPaidTimestampIso(paidDateIso) })
                .eq("id", parcelaId)
                .eq("user_id", user.id);
            if (error) throw error;

            showToast("Parcela marcada como recebida!", "success");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao confirmar parcela.", "error");
            throw err;
        }
    };

    const desfazerParcelaJuros = async (parcelaId: string) => {
        if (!user) throw new Error("Usuário não autenticado.");
        const parcel = emprestimosMeses.find((m) => m.id === parcelaId);
        const parentLoan = parcel ? emprestimos.find((e) => e.id === parcel.emprestimo_id) : null;
        if (parentLoan?.status === "pago") {
            showToast("Reabra o contrato primeiro para poder estornar uma parcela.", "warning");
            return;
        }

        setSyncStatus("syncing");
        try {
            const { error } = await supabase
                .from("emprestimo_meses")
                .update({ pago: false, pago_em: null })
                .eq("id", parcelaId)
                .eq("user_id", user.id);
            if (error) throw error;

            showToast("Parcela estornada para pendente.", "info");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao estornar parcela.", "error");
            throw err;
        }
    };

    // --- AMORTIZAÇÕES PARCIAIS (ABATIMENTO DO SALDO DEVEDOR) ---

    const recalcularJurosAposAmortizacoes = async (
        loan: Emprestimo,
        allAmortsForLoan: EmprestimoAmortizacao[]
    ) => {
        if (!user || loan.tipo === "cartao") return;
        const principalInicial = roundMoney(Number(loan.valor_emprestado || 0));
        const totalAmort = roundMoney(
            Math.min(
                principalInicial,
                allAmortsForLoan.reduce((acc, a) => acc + Number(a.valor_amortizado || 0), 0)
            )
        );
        const novoSaldoDevedor = roundMoney(Math.max(0, principalInicial - totalAmort));

        if (loan.cobranca_mensal && !loan.juros_antecipados) {
            // Modelo 2: recalcula TODAS as parcelas pendentes sobre o novo saldo devedor!
            const novoJurosMensal = roundMoney((novoSaldoDevedor * Number(loan.juros_mensal || 0)) / 100);
            const { error: pUpdErr } = await supabase
                .from("emprestimo_meses")
                .update({ valor_juros: novoJurosMensal })
                .eq("emprestimo_id", loan.id)
                .eq("user_id", user.id)
                .eq("pago", false);
            if (pUpdErr) throw pUpdErr;

            // Recalcula juros_total_contratado somando pagas + novas pendentes
            const loanMonths = emprestimosMeses.filter((m) => m.emprestimo_id === loan.id);
            const paidSum = loanMonths.filter((m) => m.pago).reduce((acc, m) => acc + Number(m.valor_juros || 0), 0);
            const unpaidCount = loanMonths.filter((m) => !m.pago).length;
            const novoJurosTotal = roundMoney(paidSum + unpaidCount * novoJurosMensal);

            await supabase
                .from("emprestimos")
                .update({ juros_total_contratado: novoJurosTotal })
                .eq("id", loan.id)
                .eq("user_id", user.id);
        } else if (!loan.juros_antecipados) {
            // Pagamento Único pós-fixado: recalcula juros pró-rata por trecho diário!
            const recalc = calcularFinanceiroComum(
                principalInicial,
                Number(loan.juros_mensal || 0),
                loan.data_inicio,
                loan.data_fim,
                { amortizacoes: allAmortsForLoan }
            );
            await supabase
                .from("emprestimos")
                .update({ juros_total_contratado: recalc.totalInterest })
                .eq("id", loan.id)
                .eq("user_id", user.id);
        }
    };

    const adicionarAmortizacao = async (
        emprestimoId: string,
        valorAmortizado: number,
        dataAmortizacao: string,
        observacao?: string
    ) => {
        if (!user) throw new Error("Usuário não autenticado.");
        const loan = emprestimos.find((e) => e.id === emprestimoId);
        if (!loan) throw new Error("Empréstimo não encontrado.");

        const valor = roundMoney(Number(valorAmortizado));
        if (!Number.isFinite(valor) || valor <= 0) {
            throw new Error("Informe um valor válido maior que zero.");
        }

        const existingAmorts = emprestimosAmortizacoes.filter((a) => a.emprestimo_id === emprestimoId);
        const jaAmortizado = roundMoney(existingAmorts.reduce((acc, a) => acc + Number(a.valor_amortizado || 0), 0));
        const saldoRestante = roundMoney(Math.max(0, Number(loan.valor_emprestado) - jaAmortizado));

        if (valor > saldoRestante + 0.01) {
            throw new Error(`O abatimento não pode exceder o saldo devedor atual (R$ ${saldoRestante.toFixed(2).replace(".", ",")}).`);
        }

        setSyncStatus("syncing");
        try {
            const { data: inserted, error } = await supabase
                .from("emprestimo_amortizacoes")
                .insert({
                    emprestimo_id: emprestimoId,
                    user_id: user.id,
                    valor_amortizado: Math.min(valor, saldoRestante),
                    data_amortizacao: (dataAmortizacao || getTodayBRT()).slice(0, 10),
                    observacao: observacao?.trim() || null,
                })
                .select("*")
                .single();

            if (error) {
                if (/relation .* does not exist/i.test(error.message)) {
                    throw new Error("Execute a migration SQL v2.5 no Supabase para ativar o Abatimento de Saldo.");
                }
                throw error;
            }

            const nextList = [...existingAmorts, inserted as EmprestimoAmortizacao];
            await recalcularJurosAposAmortizacoes(loan, nextList);

            showToast("Abatimento registrado e juros futuros recalculados!", "success");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast(err instanceof Error ? err.message : "Erro ao registrar abatimento.", "error");
            throw err;
        }
    };

    const estornarAmortizacao = async (amortizacaoId: string) => {
        if (!user) throw new Error("Usuário não autenticado.");
        const target = emprestimosAmortizacoes.find((a) => a.id === amortizacaoId);
        if (!target) return;
        const loan = emprestimos.find((e) => e.id === target.emprestimo_id);

        setSyncStatus("syncing");
        try {
            const { error } = await supabase
                .from("emprestimo_amortizacoes")
                .delete()
                .eq("id", amortizacaoId)
                .eq("user_id", user.id);
            if (error) throw error;

            if (loan) {
                const remaining = emprestimosAmortizacoes.filter(
                    (a) => a.emprestimo_id === loan.id && a.id !== amortizacaoId
                );
                await recalcularJurosAposAmortizacoes(loan, remaining);
            }

            showToast("Abatimento estornado e juros restaurados.", "info");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao estornar abatimento.", "error");
            throw err;
        }
    };

    const renovarEmprestimo = async (
        origemId: string,
        novoContrato: Omit<Emprestimo, "id" | "created_at" | "user_id">
    ): Promise<string> => {
        if (!user) throw new Error("Usuário não autenticado.");
        const origem = emprestimos.find((e) => e.id === origemId);
        if (origem && origem.status === "ativo") {
            await marcarEmprestimoPago(origemId);
        }
        return adicionarEmprestimo({
            ...novoContrato,
            contrato_origem_id: origemId,
        });
    };

    // --- CALENDÁRIO NIS COM RECÁLCULO REAL DAS PARCELAS ATIVAS ---

    const salvarCalendarioNis = async (
        novoCalendario: Record<number, number>,
        recalcularAtivos: boolean = true
    ): Promise<number> => {
        if (!user) throw new Error("Usuário não autenticado.");
        setSyncStatus("syncing");
        try {
            const rows = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((digit) => ({
                final_nis: digit,
                dia_pagamento: Math.min(31, Math.max(1, Math.floor(Number(novoCalendario[digit]) || DEFAULT_NIS_DAYS[digit]))),
            }));

            const { error } = await supabase
                .from("calendario_nis")
                .upsert(rows, { onConflict: "final_nis" });
            if (error) throw error;

            let updatedInstallments = 0;

            // CORRIGIDO P0: recalcula data_vencimento das parcelas pendentes e data_fim dos contratos Cartão ativos!
            if (recalcularAtivos) {
                const activeCartaoLoans = emprestimos.filter(
                    (e) => e.status === "ativo" && e.tipo === "cartao"
                );
                for (const loan of activeCartaoLoans) {
                    const cron = calcularCronogramaCartao(
                        loan.data_inicio,
                        loan.cartao_final_nis ?? 1,
                        loan.cartao_quantidade_meses ?? 1,
                        Number(loan.cartao_valor_retirada || 0),
                        novoCalendario
                    );
                    if (!cron.isValidDates) continue;

                    const scheduleByYm = new Map(cron.installments.map((inst) => [inst.mes_referencia, inst.data_vencimento]));
                    const unpaidRows = emprestimosMeses.filter((m) => m.emprestimo_id === loan.id && !m.pago);

                    for (const row of unpaidRows) {
                        const newDue = scheduleByYm.get(row.mes_referencia.slice(0, 7));
                        if (!newDue || newDue === row.data_vencimento?.slice(0, 10)) continue;
                        const { error: uErr } = await supabase
                            .from("emprestimo_meses")
                            .update({ data_vencimento: newDue })
                            .eq("id", row.id)
                            .eq("user_id", user.id);
                        if (!uErr) updatedInstallments += 1;
                    }

                    if (cron.dataFim && cron.dataFim !== loan.data_fim?.slice(0, 10)) {
                        await supabase
                            .from("emprestimos")
                            .update({ data_fim: cron.dataFim, dias_contratados: cron.dias })
                            .eq("id", loan.id)
                            .eq("user_id", user.id);
                    }
                }
            }

            showToast(
                updatedInstallments > 0
                    ? `Calendário NIS salvo e ${updatedInstallments} parcela(s) reagendada(s)!`
                    : "Calendário NIS sincronizado com sucesso!",
                "success"
            );
            await fetchData({ includeCapital: false });
            return updatedInstallments;
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao salvar calendário NIS.", "error");
            throw err;
        }
    };

    return (
        <AppContext.Provider
            value={{
                imoveis,
                imoveisPagamentos,
                imoveisGastos,
                emprestimos,
                emprestimosMeses,
                emprestimosAmortizacoes,
                nisCalendar,
                capitalSummary,
                capitalLoading,
                capitalError,
                loading,
                syncStatus,
                lastSync,
                hideValues,
                toggleHideValues,
                adicionarImovel,
                atualizarImovel,
                deletarImovel,
                receberPagamento,
                desfazerPagamentoAluguel,
                excluirPagamentoAluguel,
                adicionarGasto,
                atualizarGasto,
                deletarGasto,
                adicionarEmprestimo,
                atualizarEmprestimo,
                marcarEmprestimoPago,
                desfazerPagamentoEmprestimo,
                deletarEmprestimo,
                pagarParcelaJuros,
                desfazerParcelaJuros,
                adicionarAmortizacao,
                estornarAmortizacao,
                renovarEmprestimo,
                salvarCalendarioNis,
                refreshData: () => fetchData({ includeCapital: true }),
                refreshCapital: fetchCapital,
                setCapitalSummaryDirect,
            }}
        >
            {children}
        </AppContext.Provider>
    );
}

export function useApp() {
    const context = useContext(AppContext);
    if (!context) {
        throw new Error("useApp must be used within an AppProvider");
    }
    return context;
}
