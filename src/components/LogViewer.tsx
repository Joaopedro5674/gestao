"use client";

import React, { useEffect, useState, useCallback } from "react";
import { supabase } from "@/lib/supabaseClient";
import { RefreshCw, CheckCircle2, AlertCircle, Terminal } from "lucide-react";
import Modal from "./ui/Modal";
import { formatDateTimeBR } from "@/utils/dateBrt";
import type { CronLog } from "@/types";

interface LogViewerProps {
    isOpen: boolean;
    onClose: () => void;
}

export default function LogViewer({ isOpen, onClose }: LogViewerProps) {
    const [logs, setLogs] = useState<CronLog[]>([]);
    const [loading, setLoading] = useState(false);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);

    const fetchLogs = useCallback(async () => {
        setLoading(true);
        setErrorMsg(null);
        try {
            const { data, error } = await supabase
                .from("cron_logs")
                .select("*")
                .order("executed_at", { ascending: false })
                .limit(30);

            if (error) {
                setErrorMsg("Não foi possível carregar os registros de log.");
                return;
            }
            setLogs((data || []) as CronLog[]);
        } catch {
            setErrorMsg("Falha de conexão ao consultar logs.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (isOpen) {
            void fetchLogs();
        }
    }, [isOpen, fetchLogs]);

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title="Logs de Execução & Rotinas"
            subtitle="Histórico real das execuções de manutenção, sincronização CDI e snapshots."
            size="md"
            footer={
                <>
                    <button type="button" onClick={() => void fetchLogs()} className="btn btn-secondary" disabled={loading}>
                        <RefreshCw size={15} className={loading ? "spin-anim" : ""} />
                        Atualizar
                    </button>
                    <button type="button" onClick={onClose} className="btn btn-primary">
                        Fechar
                    </button>
                </>
            }
        >
            {loading ? (
                <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
                    <div className="skeleton" style={{ height: 54 }} />
                    <div className="skeleton" style={{ height: 54 }} />
                    <div className="skeleton" style={{ height: 54 }} />
                </div>
            ) : errorMsg ? (
                <div className="card-subtle" style={{ borderColor: "var(--danger-border)", color: "var(--danger)", fontSize: "0.86rem" }}>
                    {errorMsg}
                </div>
            ) : logs.length === 0 ? (
                <div className="empty-state">
                    <div className="empty-state-icon">
                        <Terminal size={22} />
                    </div>
                    <div style={{ fontWeight: 600 }}>Nenhum registro encontrado</div>
                    <p style={{ fontSize: "0.84rem" }}>As execuções do cron diário aparecerão aqui.</p>
                </div>
            ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
                    {logs.map((log) => {
                        const isErr = log.status === "error";
                        return (
                            <div
                                key={log.id}
                                className="card-subtle"
                                style={{
                                    display: "flex",
                                    alignItems: "flex-start",
                                    justifyContent: "space-between",
                                    gap: "0.75rem",
                                    borderColor: isErr ? "var(--danger-border)" : "var(--border-subtle)",
                                }}
                            >
                                <div style={{ display: "flex", alignItems: "flex-start", gap: "0.65rem", minWidth: 0 }}>
                                    {isErr ? (
                                        <AlertCircle size={17} className="text-danger" style={{ marginTop: 2, flexShrink: 0 }} />
                                    ) : (
                                        <CheckCircle2 size={17} className="text-success" style={{ marginTop: 2, flexShrink: 0 }} />
                                    )}
                                    <div style={{ minWidth: 0 }}>
                                        <div style={{ fontSize: "0.85rem", fontWeight: 600, color: "var(--text-primary)" }}>
                                            {log.type || log.source || "Rotina do Sistema"}
                                        </div>
                                        {log.message && (
                                            <div
                                                style={{
                                                    fontSize: "0.78rem",
                                                    color: "var(--text-secondary)",
                                                    marginTop: 2,
                                                    overflowWrap: "anywhere",
                                                }}
                                            >
                                                {log.message}
                                            </div>
                                        )}
                                    </div>
                                </div>
                                <span className="mono text-muted" style={{ fontSize: "0.74rem", whiteSpace: "nowrap", flexShrink: 0 }}>
                                    {formatDateTimeBR(log.executed_at)}
                                </span>
                            </div>
                        );
                    })}
                </div>
            )}
        </Modal>
    );
}
