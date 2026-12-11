"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    Landmark,
    Plus,
    ArrowDownLeft,
    RefreshCw,
    Eye,
    EyeOff,
    Layers,
    Scale,
    History,
    Settings2,
    TrendingUp,
    Combine,
    Database,
    AlertTriangle,
} from "lucide-react";
import { useApp } from "@/context/AppContext";
import { authFetch } from "@/lib/authFetch";
import { useToast } from "@/components/ToastProvider";
import DeleteConfirmModal from "@/components/DeleteConfirmModal";
import ConfirmationModal from "@/components/ConfirmationModal";
import LotsTab from "@/components/capital/LotsTab";
import WithdrawalsTab from "@/components/capital/WithdrawalsTab";
import ConciliationTab from "@/components/capital/ConciliationTab";
import TimeMachineTab from "@/components/capital/TimeMachineTab";
import RulesTab from "@/components/capital/RulesTab";
import {
    AporteModal,
    EditBankModal,
    EditRuleModal,
    ResgateModal,
} from "@/components/capital/CapitalModals";
import { formatBRL } from "@/utils/formatters";
import type {
    CapitalBankItem,
    CapitalBankSummary,
    CapitalLotSummary,
    CapitalRuleItem,
    CapitalSummarySnapshot,
    CapitalWithdrawalHistoryItem,
    ConciliationHistoryItem,
    DailySnapshotHistoryRow,
} from "@/components/capital/types";

type CapitalTab = "lotes" | "resgates" | "conciliacao" | "timemachine" | "regras";

export default function CapitalPage() {
    const { hideValues, toggleHideValues, setCapitalSummaryDirect } = useApp();
    const { showToast } = useToast();

    const [activeTab, setActiveTab] = useState<CapitalTab>("lotes");
    const [selectedBankId, setSelectedBankId] = useState<string>("ALL");

    const [loading, setLoading] = useState(true);
    const [syncing, setSyncing] = useState(false);
    const [backfilling, setBackfilling] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);

    const [summary, setSummary] = useState<CapitalSummarySnapshot | null>(null);
    const [banksCatalog, setBanksCatalog] = useState<CapitalBankItem[]>([]);
    const [rules, setRules] = useState<CapitalRuleItem[]>([]);
    const [withdrawals, setWithdrawals] = useState<CapitalWithdrawalHistoryItem[]>([]);
    const [conciliations, setConciliations] = useState<ConciliationHistoryItem[]>([]);
    const [snapshots, setSnapshots] = useState<DailySnapshotHistoryRow[]>([]);

    const loadedTabsRef = useRef<{ resgates: boolean; conciliacao: boolean; timemachine: boolean }>({
        resgates: false,
        conciliacao: false,
        timemachine: false,
    });

    // Modais
    const [aporteOpen, setAporteOpen] = useState(false);
    const [resgateOpen, setResgateOpen] = useState(false);
    const [resgateInitialLot, setResgateInitialLot] = useState<CapitalLotSummary | null>(null);
    const [editingBank, setEditingBank] = useState<CapitalBankItem | null>(null);
    const [editingRule, setEditingRule] = useState<CapitalRuleItem | null>(null);
    const [deleteLotTarget, setDeleteLotTarget] = useState<CapitalLotSummary | null>(null);
    const [deleteBankTarget, setDeleteBankTarget] = useState<CapitalBankItem | null>(null);
    const [deleteRuleTarget, setDeleteRuleTarget] = useState<CapitalRuleItem | null>(null);
    const [consolidateTarget, setConsolidateTarget] = useState<CapitalBankSummary | null>(null);
    const [rolloverTarget, setRolloverTarget] = useState<CapitalLotSummary | null>(null);

    const loadCore = useCallback(async (isInitial = false) => {
        if (isInitial) setLoading(true);
        else setSyncing(true);
        setLoadError(null);

        try {
            const [sumRes, rulesRes] = await Promise.all([
                authFetch("/api/capital/summary"),
                authFetch("/api/capital/rules"),
            ]);

            if (!sumRes.ok) {
                const errJson = await sumRes.json().catch(() => ({}));
                throw new Error(errJson.error || "Não foi possível carregar o resumo de Capital.");
            }
            const sumData = (await sumRes.json()) as CapitalSummarySnapshot;
            setSummary(sumData);
            // Atualiza o AppContext diretamente sem disparar segundo GET /api/capital/summary!
            setCapitalSummaryDirect(sumData);

            if (rulesRes.ok) {
                const rData = await rulesRes.json();
                setBanksCatalog((rData.banks || []) as CapitalBankItem[]);
                setRules((rData.rules || []) as CapitalRuleItem[]);
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : "Erro ao sincronizar módulo Capital.";
            setLoadError(msg);
            showToast(msg, "error");
        } finally {
            setLoading(false);
            setSyncing(false);
        }
    }, [showToast, setCapitalSummaryDirect]);

    const loadTabData = useCallback(async (tab: CapitalTab, force = false) => {
        try {
            if (tab === "resgates" && (force || !loadedTabsRef.current.resgates)) {
                const res = await authFetch("/api/capital/withdrawals");
                if (res.ok) {
                    const data = await res.json();
                    setWithdrawals((data.withdrawals || []) as CapitalWithdrawalHistoryItem[]);
                    loadedTabsRef.current.resgates = true;
                }
            } else if (tab === "conciliacao" && (force || !loadedTabsRef.current.conciliacao)) {
                const res = await authFetch("/api/capital/conciliate");
                if (res.ok) {
                    const data = await res.json();
                    setConciliations((data.history || []) as ConciliationHistoryItem[]);
                    loadedTabsRef.current.conciliacao = true;
                }
            } else if (tab === "timemachine" && (force || !loadedTabsRef.current.timemachine)) {
                const res = await authFetch("/api/capital/history");
                if (res.ok) {
                    const data = await res.json();
                    setSnapshots((data.history || []) as DailySnapshotHistoryRow[]);
                    loadedTabsRef.current.timemachine = true;
                }
            }
        } catch (err) {
            console.error(`Erro ao carregar aba ${tab}:`, err);
        }
    }, []);

    useEffect(() => {
        void loadCore(true);
    }, [loadCore]);

    useEffect(() => {
        void loadTabData(activeTab, false);
    }, [activeTab, loadTabData]);

    const handleMutationSuccess = useCallback(async () => {
        await loadCore(false);
        const refreshes: Promise<void>[] = [];
        if (loadedTabsRef.current.resgates || activeTab === "resgates") refreshes.push(loadTabData("resgates", true));
        if (loadedTabsRef.current.conciliacao || activeTab === "conciliacao") refreshes.push(loadTabData("conciliacao", true));
        if (loadedTabsRef.current.timemachine || activeTab === "timemachine") refreshes.push(loadTabData("timemachine", true));
        await Promise.all(refreshes);
    }, [loadCore, loadTabData, activeTab]);

    const handleBackfillCdi = async () => {
        setBackfilling(true);
        try {
            const res = await authFetch("/api/capital/backfill-cdi", {
                method: "POST",
                body: JSON.stringify({}),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || "Falha ao sincronizar CDI histórico.");
            showToast(
                `CDI sincronizado do BCB: ${data.synced_days} dias úteis (${data.from} a ${data.to})!`,
                "success"
            );
            await handleMutationSuccess();
        } catch (err) {
            showToast(err instanceof Error ? err.message : "Erro ao sincronizar CDI.", "error");
        } finally {
            setBackfilling(false);
        }
    };

    // Verifica quais bancos realmente têm >=2 lotes do MESMO produto (para só exibir Consolidar quando fizer sentido)
    const consolidatableBankIds = useMemo(() => {
        const result = new Set<string>();
        const countsByBankProduct = new Map<string, number>();
        for (const lot of summary?.lots || []) {
            const key = `${lot.bank_id}::${lot.product_id}`;
            const next = (countsByBankProduct.get(key) || 0) + 1;
            countsByBankProduct.set(key, next);
            if (next >= 2) result.add(lot.bank_id);
        }
        return result;
    }, [summary]);

    const handleDeleteLot = async () => {
        if (!deleteLotTarget) return;
        const res = await authFetch(`/api/capital/lots?id=${encodeURIComponent(deleteLotTarget.lot_id)}`, {
            method: "DELETE",
        });
        if (!res.ok) {
            showToast("Erro ao excluir lote.", "error");
            return;
        }
        showToast("Lote excluído.", "info");
        setDeleteLotTarget(null);
        await handleMutationSuccess();
    };

    const handleDeleteBank = async () => {
        if (!deleteBankTarget) return;
        const res = await authFetch(`/api/capital/banks?id=${encodeURIComponent(deleteBankTarget.id)}`, {
            method: "DELETE",
        });
        if (!res.ok) {
            showToast("Erro ao remover instituição.", "error");
            return;
        }
        showToast("Instituição removida.", "info");
        setDeleteBankTarget(null);
        await handleMutationSuccess();
    };

    const handleDeleteRule = async () => {
        if (!deleteRuleTarget) return;
        const res = await authFetch(`/api/capital/rules?id=${encodeURIComponent(deleteRuleTarget.id)}`, {
            method: "DELETE",
        });
        if (!res.ok) {
            showToast("Erro ao remover produto.", "error");
            return;
        }
        showToast("Produto arquivado.", "info");
        setDeleteRuleTarget(null);
        await handleMutationSuccess();
    };

    const handleConsolidate = async () => {
        if (!consolidateTarget) return;
        const res = await authFetch("/api/capital/lots/consolidate", {
            method: "POST",
            body: JSON.stringify({ bank_id: consolidateTarget.id }),
        });
        const data = await res.json();
        if (!res.ok) {
            showToast(data.error || "Não foi possível consolidar.", "error");
            setConsolidateTarget(null);
            return;
        }
        showToast(`${data.lots_closed} lotes consolidados por produto!`, "success");
        setConsolidateTarget(null);
        await handleMutationSuccess();
    };

    const handleRolloverLot = async () => {
        if (!rolloverTarget) return;
        const res = await authFetch("/api/capital/lots/rollover", {
            method: "POST",
            body: JSON.stringify({ lot_id: rolloverTarget.lot_id }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            showToast(data.error || "Não foi possível reaplicar o lote.", "error");
            setRolloverTarget(null);
            return;
        }
        showToast(
            `Lote reaplicado! IR recolhido: ${formatBRL(Number(data.ir_paid || 0))} · Novo principal: ${formatBRL(Number(data.reinvested_net || 0))}`,
            "success"
        );
        setRolloverTarget(null);
        await handleMutationSuccess();
    };

    if (loading) {
        return (
            <div className="page-shell">
                <div className="skeleton" style={{ height: 48, width: 260, marginBottom: 20 }} />
                <div className="skeleton" style={{ height: 185, marginBottom: 20 }} />
                <div className="grid-3">
                    <div className="skeleton" style={{ height: 120 }} />
                    <div className="skeleton" style={{ height: 120 }} />
                    <div className="skeleton" style={{ height: 120 }} />
                </div>
            </div>
        );
    }

    const banksSummary = summary?.banks || [];
    const activeBanksSummary = banksSummary.filter((b) => b.lot_count > 0);

    return (
        <div className="page-shell">
            {/* Header */}
            <header className="page-header">
                <div>
                    <div className="page-eyebrow">
                        <Landmark size={13} />
                        <span>Core Banking · Renda Fixa B3</span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.65rem", flexWrap: "wrap" }}>
                        <h1>Capital & Investimentos</h1>
                        {summary && (
                            <span className="badge badge-success mono">
                                <TrendingUp size={12} /> CDI {summary.cdi_annual_rate.toFixed(2).replace(".", ",")}% a.a.
                                {summary.weighted_cdi_pct ? ` · Carteira ${summary.weighted_cdi_pct.toFixed(1).replace(".", ",")}%` : ""}
                            </span>
                        )}
                    </div>
                </div>

                <div className="header-actions">
                    <button
                        type="button"
                        onClick={toggleHideValues}
                        className="btn btn-secondary btn-icon hide-below-desktop"
                        aria-label={hideValues ? "Mostrar valores" : "Ocultar valores"}
                    >
                        {hideValues ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                    <button
                        type="button"
                        onClick={() => void handleBackfillCdi()}
                        className="btn btn-secondary btn-sm"
                        disabled={backfilling}
                        title="Baixa toda a série oficial de CDI do Banco Central (SGS 12) desde seu primeiro aporte"
                    >
                        <Database size={14} className={backfilling ? "spin-anim" : ""} />
                        {backfilling ? "Sincronizando..." : "CDI BCB"}
                    </button>
                    <button
                        type="button"
                        onClick={() => void handleMutationSuccess()}
                        className="btn btn-secondary btn-icon hide-below-desktop"
                        aria-label="Sincronizar Capital"
                    >
                        <RefreshCw size={16} className={syncing ? "spin-anim" : ""} />
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            setResgateInitialLot(null);
                            setResgateOpen(true);
                        }}
                        className="btn btn-danger-outline btn-sm"
                    >
                        <ArrowDownLeft size={15} /> Resgatar
                    </button>
                    <button type="button" onClick={() => setAporteOpen(true)} className="btn btn-primary btn-sm">
                        <Plus size={15} /> Aporte
                    </button>
                </div>
            </header>

            {loadError && (
                <div
                    className="card-subtle"
                    style={{
                        marginBottom: "1rem",
                        background: "var(--danger-soft)",
                        borderColor: "var(--danger-border)",
                        color: "var(--danger)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "0.75rem",
                    }}
                >
                    <span style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.86rem" }}>
                        <AlertTriangle size={16} /> {loadError}
                    </span>
                    <button type="button" onClick={() => void loadCore(false)} className="btn btn-secondary btn-sm">
                        Tentar novamente
                    </button>
                </div>
            )}

            {/* Hero Patrimonial de Capital */}
            <section className="hero-card" style={{ marginBottom: "1.25rem" }}>
                <div
                    style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                        gap: "1.25rem",
                        alignItems: "center",
                    }}
                >
                    <div>
                        <span className="kpi-label">Patrimônio Líquido (Resgatável Hoje)</span>
                        <div className="mono" style={{ fontSize: "clamp(1.85rem, 3.5vw, 2.55rem)", fontWeight: 800, marginTop: "0.25rem" }}>
                            {formatBRL(summary?.total_net_balance ?? 0, { hide: hideValues })}
                        </div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem 0.65rem", fontSize: "0.8rem", color: "var(--text-secondary)", marginTop: "0.35rem" }}>
                            <span style={{ whiteSpace: "nowrap" }}>
                                Principal ativo:{" "}
                                <strong className="mono text-primary">
                                    {formatBRL(summary?.total_principal ?? 0, { hide: hideValues })}
                                </strong>
                            </span>
                            <span style={{ whiteSpace: "nowrap" }}>
                                Bruto:{" "}
                                <strong className="mono">
                                    {formatBRL(summary?.total_gross_balance ?? 0, { hide: hideValues })}
                                </strong>
                            </span>
                        </div>
                    </div>

                    <div className="grid-2" style={{ gap: "0.7rem" }}>
                        <div className="card-subtle" style={{ background: "rgba(9,11,16,0.55)" }}>
                            <div className="kpi-label">Rendimento Hoje (Líq.)</div>
                            <div className="kpi-value text-success">
                                {formatBRL(summary?.total_daily_yield_net ?? 0, { hide: hideValues, showSign: true })}
                            </div>
                        </div>
                        <div className="card-subtle" style={{ background: "rgba(9,11,16,0.55)" }}>
                            <div className="kpi-label">Rendimento no Mês (Líq.)</div>
                            <div className="kpi-value text-info">
                                {formatBRL(summary?.total_monthly_yield_net ?? 0, { hide: hideValues, showSign: true })}
                            </div>
                        </div>
                        <div className="card-subtle" style={{ background: "rgba(9,11,16,0.55)" }}>
                            <div className="kpi-label">Lucro Acumulado</div>
                            <div className="kpi-value text-success" style={{ fontSize: "1.1rem" }}>
                                {formatBRL(summary?.total_accumulated_yield_net ?? 0, { hide: hideValues, showSign: true })}
                            </div>
                        </div>
                        <div className="card-subtle" style={{ background: "rgba(9,11,16,0.55)" }}>
                            <div className="kpi-label">IOF + IR Provisório</div>
                            <div className="kpi-value text-warning" style={{ fontSize: "1.1rem" }}>
                                {formatBRL((summary?.total_iof_provisioned ?? 0) + (summary?.total_ir_provisioned ?? 0), { hide: hideValues })}
                            </div>
                        </div>
                    </div>
                </div>
            </section>

            {/* Cards das Instituições com Saldo */}
            {activeBanksSummary.length > 0 && (
                <section className="grid-3" style={{ marginBottom: "1.5rem" }}>
                    {activeBanksSummary.map((bank) => (
                        <article
                            key={bank.id}
                            className="card"
                            style={{
                                borderTop: `3px solid ${bank.brand_color || "var(--accent)"}`,
                                display: "flex",
                                flexDirection: "column",
                                gap: "0.75rem",
                            }}
                        >
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setSelectedBankId(bank.id);
                                        setActiveTab("lotes");
                                    }}
                                    style={{ fontWeight: 700, fontSize: "1rem", cursor: "pointer", textAlign: "left" }}
                                >
                                    {bank.name}
                                </button>
                                <span className="badge badge-neutral mono">
                                    {bank.lot_count} {bank.lot_count === 1 ? "lote" : "lotes"}
                                </span>
                            </div>

                            <div>
                                <div className="mono" style={{ fontSize: "1.35rem", fontWeight: 800 }}>
                                    {formatBRL(bank.net_balance, { hide: hideValues })}
                                </div>
                                <div style={{ fontSize: "0.78rem", color: "var(--success)", marginTop: "0.15rem" }}>
                                    Hoje: <span className="mono">{formatBRL(bank.daily_yield_net, { hide: hideValues, showSign: true })}</span>
                                </div>
                            </div>

                            <div style={{ display: "flex", gap: "0.45rem", marginTop: "auto" }}>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setSelectedBankId(bank.id);
                                        setActiveTab("conciliacao");
                                    }}
                                    className="btn btn-secondary btn-sm"
                                    style={{ flex: 1 }}
                                >
                                    <Scale size={13} /> Conciliar
                                </button>
                                {consolidatableBankIds.has(bank.id) && (
                                    <button
                                        type="button"
                                        onClick={() => setConsolidateTarget(bank)}
                                        className="btn btn-ghost btn-sm"
                                        title="Consolidar múltiplos lotes do mesmo produto"
                                    >
                                        <Combine size={13} /> Consolidar
                                    </button>
                                )}
                            </div>
                        </article>
                    ))}
                </section>
            )}

            {/* Barra de Sub-Abas */}
            <div style={{ marginBottom: "1.25rem", overflowX: "auto" }}>
                <div className="tabs-bar">
                    <button
                        type="button"
                        onClick={() => setActiveTab("lotes")}
                        className={`tab-btn ${activeTab === "lotes" ? "tab-btn-active" : ""}`}
                    >
                        <Layers size={15} /> Lotes ({summary?.lots.length ?? 0})
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab("resgates")}
                        className={`tab-btn ${activeTab === "resgates" ? "tab-btn-active" : ""}`}
                    >
                        <ArrowDownLeft size={15} /> Resgates{loadedTabsRef.current.resgates ? ` (${withdrawals.length})` : ""}
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab("conciliacao")}
                        className={`tab-btn ${activeTab === "conciliacao" ? "tab-btn-active" : ""}`}
                    >
                        <Scale size={15} /> Conciliação
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab("timemachine")}
                        className={`tab-btn ${activeTab === "timemachine" ? "tab-btn-active" : ""}`}
                    >
                        <History size={15} /> Máquina do Tempo
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab("regras")}
                        className={`tab-btn ${activeTab === "regras" ? "tab-btn-active" : ""}`}
                    >
                        <Settings2 size={15} /> Regras & Bancos
                    </button>
                </div>
            </div>

            {/* Conteúdo da Aba Ativa */}
            {activeTab === "lotes" && (
                <LotsTab
                    lots={summary?.lots || []}
                    banks={banksSummary}
                    selectedBankId={selectedBankId}
                    onSelectBank={setSelectedBankId}
                    hideValues={hideValues}
                    onRequestDeleteLot={setDeleteLotTarget}
                    onRequestWithdrawLot={(lot) => {
                        setResgateInitialLot(lot);
                        setResgateOpen(true);
                    }}
                    onRequestRolloverLot={setRolloverTarget}
                />
            )}

            {activeTab === "resgates" && (
                <WithdrawalsTab
                    withdrawals={withdrawals}
                    loading={!loadedTabsRef.current.resgates}
                    hideValues={hideValues}
                    onSuccessRefresh={handleMutationSuccess}
                />
            )}

            {activeTab === "conciliacao" && (
                <ConciliationTab
                    banks={banksSummary}
                    history={conciliations}
                    selectedBankId={selectedBankId === "ALL" ? (banksSummary[0]?.id || "") : selectedBankId}
                    onSelectBank={setSelectedBankId}
                    hideValues={hideValues}
                    onSuccessRefresh={handleMutationSuccess}
                />
            )}

            {activeTab === "timemachine" && (
                <TimeMachineTab
                    snapshots={snapshots}
                    currentSummary={summary}
                    hideValues={hideValues}
                />
            )}

            {activeTab === "regras" && (
                <RulesTab
                    banks={banksCatalog}
                    rules={rules}
                    onEditBank={setEditingBank}
                    onEditRule={setEditingRule}
                    onRequestDeleteBank={setDeleteBankTarget}
                    onRequestDeleteRule={setDeleteRuleTarget}
                    onSuccessRefresh={handleMutationSuccess}
                />
            )}

            {/* Modais */}
            <AporteModal
                isOpen={aporteOpen}
                onClose={() => setAporteOpen(false)}
                rules={rules}
                onSuccess={handleMutationSuccess}
            />

            <ResgateModal
                isOpen={resgateOpen}
                onClose={() => {
                    setResgateOpen(false);
                    setResgateInitialLot(null);
                }}
                banks={banksSummary}
                lots={summary?.lots || []}
                initialLot={resgateInitialLot}
                hideValues={hideValues}
                onSuccess={handleMutationSuccess}
            />

            <EditBankModal
                bank={editingBank}
                onClose={() => setEditingBank(null)}
                onSuccess={handleMutationSuccess}
            />

            <EditRuleModal
                rule={editingRule}
                onClose={() => setEditingRule(null)}
                onSuccess={handleMutationSuccess}
            />

            <DeleteConfirmModal
                isOpen={Boolean(deleteLotTarget)}
                onClose={() => setDeleteLotTarget(null)}
                title="Excluir Lote"
                itemName={deleteLotTarget ? `${deleteLotTarget.bank_name} — ${deleteLotTarget.product_name}` : ""}
                onConfirm={handleDeleteLot}
            />

            <DeleteConfirmModal
                isOpen={Boolean(deleteBankTarget)}
                onClose={() => setDeleteBankTarget(null)}
                title="Remover Instituição"
                itemName={deleteBankTarget?.name}
                description={`Remover "${deleteBankTarget?.name || ""}"? Se houver produtos vinculados, ela será arquivada preservando o histórico.`}
                onConfirm={handleDeleteBank}
            />

            <DeleteConfirmModal
                isOpen={Boolean(deleteRuleTarget)}
                onClose={() => setDeleteRuleTarget(null)}
                title="Remover Produto"
                itemName={deleteRuleTarget?.product?.name}
                onConfirm={handleDeleteRule}
            />

            <ConfirmationModal
                isOpen={Boolean(consolidateTarget)}
                onClose={() => setConsolidateTarget(null)}
                title="Consolidar Lotes por Produto"
                description={`Deseja consolidar múltiplos lotes do mesmo produto em ${consolidateTarget?.name || ""}? Atenção: o lote consolidado assume data base de hoje (reinicia contagem de carência de IOF/IR).`}
                confirmText="Consolidar Mesmo Assim"
                type="warning"
                onConfirm={handleConsolidate}
            />

            <ConfirmationModal
                isOpen={Boolean(rolloverTarget)}
                onClose={() => setRolloverTarget(null)}
                title="Reaplicar Lote no Vencimento"
                description={`Confirmar vencimento e reaplicação automática do lote ${rolloverTarget?.bank_name || ""} (${rolloverTarget?.product_name || ""})? O IR do ciclo (${rolloverTarget ? formatBRL(rolloverTarget.ir_amount) : ""}) será registrado e um novo lote será aberto com o saldo líquido de ${rolloverTarget ? formatBRL(rolloverTarget.net_balance) : ""}, reiniciando a contagem de prazo.`}
                confirmText="Confirmar Reaplicação"
                type="primary"
                onConfirm={handleRolloverLot}
            />
        </div>
    );
}
