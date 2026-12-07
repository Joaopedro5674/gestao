"use client";

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "@/lib/supabaseClient";
import { authFetch } from "@/lib/authFetch";
import { useAuth } from "./AuthContext";
import { useToast } from "@/components/ToastProvider";
import {
    CapitalSummarySnapshot,
    Emprestimo,
    EmprestimoMes,
    Imovel,
    ImovelGasto,
    ImovelPagamento,
} from "@/types";
import { DEFAULT_NIS_DAYS, gerarCronogramaParcelas } from "@/utils/loanEngine";
import { getNowBRT } from "@/utils/dateBrt";
import { roundMoney } from "@/utils/formatters";

export type SyncStatus = "idle" | "syncing" | "synced" | "error";

interface AppContextType {
    imoveis: Imovel[];
    imoveisPagamentos: ImovelPagamento[];
    imoveisGastos: ImovelGasto[];
    emprestimos: Emprestimo[];
    emprestimosMeses: EmprestimoMes[];
    nisCalendar: Record<number, number>;
    capitalSummary: CapitalSummarySnapshot | null;
    capitalLoading: boolean;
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
    adicionarGasto: (gasto: Omit<ImovelGasto, "id" | "created_at" | "user_id">) => Promise<void>;
    atualizarGasto: (id: string, updates: Partial<Pick<ImovelGasto, "descricao" | "valor" | "categoria" | "mes_ref">>) => Promise<void>;
    deletarGasto: (id: string) => Promise<void>;

    // Empréstimos
    adicionarEmprestimo: (emprestimo: Omit<Emprestimo, "id" | "created_at" | "user_id">) => Promise<void>;
    atualizarEmprestimo: (id: string, updates: Partial<Emprestimo>) => Promise<void>;
    marcarEmprestimoPago: (id: string) => Promise<void>;
    desfazerPagamentoEmprestimo: (id: string) => Promise<void>;
    deletarEmprestimo: (id: string) => Promise<void>;
    pagarParcelaJuros: (parcelaId: string) => Promise<void>;
    desfazerParcelaJuros: (parcelaId: string) => Promise<void>;

    // Refresh
    refreshData: () => Promise<void>;
    refreshCapital: () => Promise<void>;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const PRIVACY_STORAGE_KEY = "gestao_hide_values_v1";

export function AppProvider({ children }: { children: React.ReactNode }) {
    const { user } = useAuth();
    const { showToast } = useToast();

    const [imoveis, setImoveis] = useState<Imovel[]>([]);
    const [imoveisPagamentos, setImoveisPagamentos] = useState<ImovelPagamento[]>([]);
    const [imoveisGastos, setImoveisGastos] = useState<ImovelGasto[]>([]);
    const [emprestimos, setEmprestimos] = useState<Emprestimo[]>([]);
    const [emprestimosMeses, setEmprestimosMeses] = useState<EmprestimoMes[]>([]);
    const [nisCalendar, setNisCalendar] = useState<Record<number, number>>(DEFAULT_NIS_DAYS);
    const [capitalSummary, setCapitalSummary] = useState<CapitalSummarySnapshot | null>(null);
    const [capitalLoading, setCapitalLoading] = useState(false);

    // Separa 1ª carga (skeleton) de refreshes de background (nunca desmonta a tela!)
    const [loading, setLoading] = useState(true);
    const [syncStatus, setSyncStatus] = useState<SyncStatus>("idle");
    const [lastSync, setLastSync] = useState<Date | null>(null);
    const [hideValues, setHideValues] = useState(false);

    const hasLoadedOnceRef = useRef(false);
    const realtimeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const isFetchingRef = useRef(false);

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

    const fetchCapital = useCallback(async () => {
        if (!user) {
            setCapitalSummary(null);
            return;
        }
        setCapitalLoading(true);
        try {
            const res = await authFetch("/api/capital/summary");
            if (res.ok) {
                const data = (await res.json()) as CapitalSummarySnapshot;
                setCapitalSummary(data);
            }
        } catch (err) {
            console.warn("Capital summary sync warning:", err);
        } finally {
            setCapitalLoading(false);
        }
    }, [user]);

    const fetchData = useCallback(
        async (options?: { includeCapital?: boolean; silent?: boolean }) => {
            if (!user) {
                setImoveis([]);
                setImoveisPagamentos([]);
                setImoveisGastos([]);
                setEmprestimos([]);
                setEmprestimosMeses([]);
                setCapitalSummary(null);
                setLoading(false);
                hasLoadedOnceRef.current = false;
                return;
            }

            if (isFetchingRef.current) return;
            isFetchingRef.current = true;

            if (!hasLoadedOnceRef.current) {
                setLoading(true);
            }
            if (!options?.silent) {
                setSyncStatus("syncing");
            }

            try {
                const [imoveisRes, pagamentosRes, gastosRes, emprestimosRes, mesesRes, nisRes] =
                    await Promise.all([
                        supabase.from("imoveis").select("*").eq("user_id", user.id).order("created_at", { ascending: false }),
                        supabase.from("imoveis_pagamentos").select("*").eq("user_id", user.id).order("mes_referencia", { ascending: false }),
                        supabase.from("imoveis_gastos").select("*").eq("user_id", user.id).order("created_at", { ascending: false }),
                        supabase.from("emprestimos").select("*").eq("user_id", user.id).order("created_at", { ascending: false }),
                        supabase.from("emprestimo_meses").select("*").eq("user_id", user.id).order("mes_referencia", { ascending: true }),
                        supabase.from("calendario_nis").select("final_nis, dia_pagamento"),
                    ]);

                if (imoveisRes.error) throw imoveisRes.error;
                if (pagamentosRes.error) throw pagamentosRes.error;
                if (emprestimosRes.error) throw emprestimosRes.error;
                if (mesesRes.error) throw mesesRes.error;

                const loadedImoveis = (imoveisRes.data || []) as Imovel[];
                let loadedPagamentos = (pagamentosRes.data || []) as ImovelPagamento[];

                // Auto-geração silenciosa apenas para imóveis ativos que ainda não têm linha no mês BRT atual
                const currentYm = getNowBRT().yearMonth;
                const existingCurrentIds = new Set(
                    loadedPagamentos
                        .filter((p) => p.mes_referencia.slice(0, 7) === currentYm)
                        .map((p) => p.imovel_id)
                );

                const missingForCurrentMonth = loadedImoveis
                    .filter((im) => im.ativo && !existingCurrentIds.has(im.id))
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
                        .insert(missingForCurrentMonth)
                        .select("*");
                    if (createdRows && createdRows.length > 0) {
                        loadedPagamentos = [...(createdRows as ImovelPagamento[]), ...loadedPagamentos];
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
            }
        },
        [user, fetchCapital]
    );

    const scheduleRealtimeRefresh = useCallback(() => {
        if (realtimeTimerRef.current) clearTimeout(realtimeTimerRef.current);
        realtimeTimerRef.current = setTimeout(() => {
            void fetchData({ includeCapital: false, silent: true });
        }, 450);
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
            .on("postgres_changes", { event: "*", schema: "public", table: "imoveis", filter }, scheduleRealtimeRefresh)
            .on("postgres_changes", { event: "*", schema: "public", table: "imoveis_pagamentos", filter }, scheduleRealtimeRefresh)
            .on("postgres_changes", { event: "*", schema: "public", table: "imoveis_gastos", filter }, scheduleRealtimeRefresh)
            .on("postgres_changes", { event: "*", schema: "public", table: "emprestimos", filter }, scheduleRealtimeRefresh)
            .on("postgres_changes", { event: "*", schema: "public", table: "emprestimo_meses", filter }, scheduleRealtimeRefresh)
            .on("postgres_changes", { event: "*", schema: "public", table: "calendario_nis" }, scheduleRealtimeRefresh)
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
                nome: imovel.nome,
                valor_aluguel: roundMoney(Number(imovel.valor_aluguel)),
                ativo: imovel.ativo ?? true,
                dia_pagamento: Math.min(31, Math.max(1, Math.floor(Number(imovel.dia_pagamento) || 10))),
                endereco: imovel.endereco || null,
                telefone: imovel.telefone || null,
                cliente_nome: imovel.cliente_nome || null,
                data_inicio_contrato: imovel.data_inicio_contrato || null,
                observacoes: imovel.observacoes || null,
                user_id: user.id,
            };

            let { error } = await supabase.from("imoveis").insert(payload);
            // Fallback seguro caso as colunas novas (data_inicio_contrato/observacoes) ainda não tenham sido aplicadas na base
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
                delete legacyUpdates.observacoes;
                const retry = await supabase
                    .from("imoveis")
                    .update(legacyUpdates)
                    .eq("id", id)
                    .eq("user_id", user.id);
                error = retry.error;
            }
            if (error) throw error;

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
                options?.valor !== undefined && options.valor > 0
                    ? options.valor
                    : Number(imovel?.valor_aluguel || 0)
            );
            const paidIso = options?.pagoEm || new Date().toISOString();

            const existing = imoveisPagamentos.find(
                (p) => p.imovel_id === imovelId && p.mes_referencia.slice(0, 7) === mesRef
            );

            if (existing) {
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

            showToast("Pagamento estornado para pendente.", "info");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao estornar pagamento.", "error");
            throw err;
        }
    };

    const adicionarGasto = async (gasto: Omit<ImovelGasto, "id" | "created_at" | "user_id">) => {
        if (!user) throw new Error("Usuário não autenticado.");
        setSyncStatus("syncing");
        try {
            const normalizedMesRef = gasto.mes_ref.length === 7 ? `${gasto.mes_ref}-01` : gasto.mes_ref.slice(0, 10);
            const payload = {
                imovel_id: gasto.imovel_id,
                mes_ref: normalizedMesRef,
                descricao: gasto.descricao.trim(),
                valor: roundMoney(Number(gasto.valor)),
                categoria: gasto.categoria || "Manutenção",
                user_id: user.id,
            };

            let { error } = await supabase.from("imoveis_gastos").insert(payload);
            if (error && /column .*categoria.* does not exist/i.test(error.message)) {
                const legacy = {
                    imovel_id: payload.imovel_id,
                    mes_ref: payload.mes_ref,
                    descricao: payload.descricao,
                    valor: payload.valor,
                    user_id: payload.user_id,
                };
                const retry = await supabase.from("imoveis_gastos").insert(legacy);
                error = retry.error;
            }
            if (error) throw error;

            showToast("Gasto registrado!", "success");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao registrar gasto.", "error");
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
            const { error } = await supabase
                .from("imoveis_gastos")
                .update(updates)
                .eq("id", id)
                .eq("user_id", user.id);
            if (error) throw error;

            showToast("Gasto atualizado!", "success");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao atualizar gasto.", "error");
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

            showToast("Gasto removido.", "info");
            await fetchData({ includeCapital: false });
        } catch (err) {
            setSyncStatus("error");
            showToast("Erro ao remover gasto.", "error");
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
        const { error } = await supabase.from("emprestimo_meses").insert(rows);
        if (error && /column .*data_vencimento.* does not exist/i.test(error.message)) {
            const legacyRows = rows.map((row) => ({
                emprestimo_id: row.emprestimo_id,
                user_id: row.user_id,
                mes_referencia: row.mes_referencia,
                valor_juros: row.valor_juros,
                pago: row.pago,
            }));
            const retry = await supabase.from("emprestimo_meses").insert(legacyRows);
            if (retry.error) throw retry.error;
        } else if (error) {
            throw error;
        }
    };

    const adicionarEmprestimo = async (emprestimo: Omit<Emprestimo, "id" | "created_at" | "user_id">) => {
        if (!user) throw new Error("Usuário não autenticado.");
        setSyncStatus("syncing");
        try {
            const tipo = emprestimo.tipo || "comum";
            const cobrancaMensal = tipo === "cartao" ? true : Boolean(emprestimo.cobranca_mensal);

            // CORRIGIDO: único INSERT completo incluindo numero_cheque, observacoes e cobranca_mensal!
            const payload = {
                user_id: user.id,
                cliente_nome: emprestimo.cliente_nome.trim(),
                valor_emprestado: roundMoney(Number(emprestimo.valor_emprestado)),
                juros_mensal: roundMoney(Number(emprestimo.juros_mensal)),
                dias_contratados: Math.max(1, Math.floor(Number(emprestimo.dias_contratados) || 30)),
                juros_total_contratado: roundMoney(Number(emprestimo.juros_total_contratado)),
                data_inicio: emprestimo.data_inicio,
                data_fim: emprestimo.data_fim,
                status: emprestimo.status || "ativo",
                telefone: emprestimo.telefone || null,
                cobranca_mensal: cobrancaMensal,
                tipo,
                cartao_senha: tipo === "cartao" ? emprestimo.cartao_senha || null : null,
                cartao_valor_retirada: tipo === "cartao" ? roundMoney(Number(emprestimo.cartao_valor_retirada || 0)) : null,
                cartao_final_nis: tipo === "cartao" ? Number(emprestimo.cartao_final_nis ?? 1) : null,
                cartao_quantidade_meses: tipo === "cartao" ? Number(emprestimo.cartao_quantidade_meses ?? 1) : null,
                numero_cheque: emprestimo.numero_cheque?.trim() || null,
                observacoes: emprestimo.observacoes?.trim() || null,
            };

            const { data: created, error } = await supabase
                .from("emprestimos")
                .insert(payload)
                .select("*")
                .single();

            if (error || !created) throw error || new Error("Falha ao criar empréstimo.");

            if (cobrancaMensal) {
                const schedule = gerarCronogramaParcelas({
                    tipo,
                    cobrancaMensal,
                    valorEmprestado: payload.valor_emprestado,
                    jurosMensal: payload.juros_mensal,
                    dataInicio: payload.data_inicio,
                    dataFim: payload.data_fim,
                    cartaoFinalNis: payload.cartao_final_nis ?? undefined,
                    cartaoQuantidadeMeses: payload.cartao_quantidade_meses ?? undefined,
                    cartaoValorRetirada: payload.cartao_valor_retirada ?? undefined,
                    nisCalendar,
                });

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
            }

            showToast("Empréstimo registrado com sucesso!", "success");
            await fetchData({ includeCapital: false });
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
            const { error } = await supabase
                .from("emprestimos")
                .update(updates)
                .eq("id", id)
                .eq("user_id", user.id);

            if (error) throw error;

            // CORRIGIDO: reconcilia emprestimo_meses preservando parcelas já pagas e regenerando pendentes!
            if (existing) {
                const merged: Emprestimo = { ...existing, ...updates };
                const tipo = merged.tipo || "comum";
                const cobrancaMensal = tipo === "cartao" ? true : Boolean(merged.cobranca_mensal);

                const financialChanged =
                    updates.valor_emprestado !== undefined ||
                    updates.juros_mensal !== undefined ||
                    updates.data_inicio !== undefined ||
                    updates.data_fim !== undefined ||
                    updates.cobranca_mensal !== undefined ||
                    updates.cartao_valor_retirada !== undefined ||
                    updates.cartao_final_nis !== undefined ||
                    updates.cartao_quantidade_meses !== undefined;

                if (financialChanged && merged.status === "ativo") {
                    const currentMonths = emprestimosMeses.filter((m) => m.emprestimo_id === id);
                    const paidMesRefs = new Set(
                        currentMonths.filter((m) => m.pago).map((m) => m.mes_referencia.slice(0, 7))
                    );

                    // Remove apenas parcelas NÃO pagas para regenerar conforme contrato atualizado
                    await supabase
                        .from("emprestimo_meses")
                        .delete()
                        .eq("emprestimo_id", id)
                        .eq("user_id", user.id)
                        .eq("pago", false);

                    if (cobrancaMensal) {
                        const newSchedule = gerarCronogramaParcelas({
                            tipo,
                            cobrancaMensal,
                            valorEmprestado: Number(merged.valor_emprestado),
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

    const marcarEmprestimoPago = async (id: string) => {
        if (!user) throw new Error("Usuário não autenticado.");
        setSyncStatus("syncing");
        try {
            const paidIso = new Date().toISOString();
            const { error } = await supabase
                .from("emprestimos")
                .update({ status: "pago", data_pagamento: paidIso })
                .eq("id", id)
                .eq("user_id", user.id);
            if (error) throw error;

            // Quita também eventuais parcelas pendentes vinculadas
            await supabase
                .from("emprestimo_meses")
                .update({ pago: true, pago_em: paidIso })
                .eq("emprestimo_id", id)
                .eq("user_id", user.id)
                .eq("pago", false);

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
            const { error } = await supabase
                .from("emprestimos")
                .update({ status: "ativo", data_pagamento: null })
                .eq("id", id)
                .eq("user_id", user.id);
            if (error) throw error;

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

    const pagarParcelaJuros = async (parcelaId: string) => {
        if (!user) throw new Error("Usuário não autenticado.");
        setSyncStatus("syncing");
        try {
            const { error } = await supabase
                .from("emprestimo_meses")
                .update({ pago: true, pago_em: new Date().toISOString() })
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

    return (
        <AppContext.Provider
            value={{
                imoveis,
                imoveisPagamentos,
                imoveisGastos,
                emprestimos,
                emprestimosMeses,
                nisCalendar,
                capitalSummary,
                capitalLoading,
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
                refreshData: () => fetchData({ includeCapital: true }),
                refreshCapital: fetchCapital,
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
