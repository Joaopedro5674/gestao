"use client";

import React from "react";
import { CheckCircle2, AlertTriangle, RefreshCw, ShieldCheck } from "lucide-react";
import Modal from "./ui/Modal";
import { formatDateTimeBR } from "@/utils/dateBrt";

export interface HealthCheckData {
    dbConnected: boolean;
    lastCronAt: string | null;
    lastCronStatus: string | null;
    lastCronMessage?: string | null;
    cdiRate?: number | null;
    checkedAt: string;
}

interface SystemHealthModalProps {
    isOpen: boolean;
    onClose: () => void;
    loading: boolean;
    data: HealthCheckData | null;
    onRunMaintenance?: () => Promise<void>;
    runningMaintenance?: boolean;
}

export default function SystemHealthModal({
    isOpen,
    onClose,
    loading,
    data,
    onRunMaintenance,
    runningMaintenance = false,
}: SystemHealthModalProps) {
    const isHealthy = Boolean(data?.dbConnected && data?.lastCronStatus !== "error");

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title="Saúde & Integridade do Sistema"
            subtitle="Diagnóstico de banco Supabase, rotina diária de snapshots e taxa CDI."
            size="sm"
            footer={
                <>
                    {onRunMaintenance && (
                        <button
                            type="button"
                            onClick={() => void onRunMaintenance()}
                            className="btn btn-secondary"
                            disabled={runningMaintenance}
                        >
                            <RefreshCw size={15} className={runningMaintenance ? "spin-anim" : ""} />
                            {runningMaintenance ? "Executando..." : "Rodar Manutenção"}
                        </button>
                    )}
                    <button type="button" onClick={onClose} className="btn btn-primary">
                        Fechar
                    </button>
                </>
            }
        >
            {loading ? (
                <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                    <div className="skeleton" style={{ height: 56 }} />
                    <div className="skeleton" style={{ height: 96 }} />
                </div>
            ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
                    <div
                        className="card-subtle"
                        style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "0.75rem",
                            borderColor: isHealthy ? "var(--success-border)" : "var(--danger-border)",
                            background: isHealthy ? "var(--success-soft)" : "var(--danger-soft)",
                        }}
                    >
                        {isHealthy ? (
                            <CheckCircle2 size={22} className="text-success" />
                        ) : (
                            <AlertTriangle size={22} className="text-danger" />
                        )}
                        <div>
                            <div style={{ fontWeight: 700, fontSize: "0.92rem" }}>
                                {isHealthy ? "Operação Normal" : "Atenção Requerida"}
                            </div>
                            <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                                Verificado em {data?.checkedAt || "—"}
                            </div>
                        </div>
                    </div>

                    <div className="card-subtle" style={{ display: "flex", flexDirection: "column", gap: "0.65rem" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.85rem" }}>
                            <span className="text-secondary">Conexão Supabase</span>
                            <span className={data?.dbConnected ? "text-success" : "text-danger"} style={{ fontWeight: 600 }}>
                                {data?.dbConnected ? "Conectado" : "Falha"}
                            </span>
                        </div>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.85rem" }}>
                            <span className="text-secondary">Último Cron / Snapshot</span>
                            <span className="mono" style={{ fontSize: "0.8rem" }}>
                                {data?.lastCronAt ? formatDateTimeBR(data.lastCronAt) : "Sem registro"}
                            </span>
                        </div>
                        {data?.cdiRate && (
                            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.85rem" }}>
                                <span className="text-secondary">CDI BCB Ativo</span>
                                <span className="mono text-success" style={{ fontWeight: 600 }}>
                                    {data.cdiRate.toFixed(2).replace(".", ",")}% a.a.
                                </span>
                            </div>
                        )}
                        {data?.lastCronMessage && (
                            <div
                                style={{
                                    marginTop: "0.25rem",
                                    paddingTop: "0.6rem",
                                    borderTop: "1px solid var(--border-subtle)",
                                    fontSize: "0.78rem",
                                    color: "var(--text-muted)",
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "0.4rem",
                                }}
                            >
                                <ShieldCheck size={14} className="text-accent" />
                                <span>{data.lastCronMessage}</span>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </Modal>
    );
}
