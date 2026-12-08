"use client";

import React, { useEffect, useState, useCallback } from "react";
import { supabase } from "@/lib/supabaseClient";
import { formatDateTimeBR } from "@/utils/dateBrt";
import { Activity, AlertCircle, CheckCircle2, RefreshCw } from "lucide-react";

interface SystemStatusProps {
    onOpenDetails?: () => void;
}

export default function SystemStatus({ onOpenDetails }: SystemStatusProps) {
    const [status, setStatus] = useState<"loading" | "ok" | "warning" | "error">("loading");
    const [lastExec, setLastExec] = useState<string | null>(null);

    const checkStatus = useCallback(async () => {
        try {
            const { data, error } = await supabase
                .from("cron_logs")
                .select("executed_at, status")
                .order("executed_at", { ascending: false })
                .limit(1)
                .maybeSingle();

            if (error) {
                setStatus("error");
                return;
            }
            if (!data || !data.executed_at) {
                setStatus("warning");
                setLastExec(null);
                return;
            }
            setLastExec(data.executed_at);
            const execMs = new Date(data.executed_at).getTime();
            if (!Number.isFinite(execMs)) {
                setStatus("warning");
                return;
            }
            const hours = (Date.now() - execMs) / (1000 * 60 * 60);
            setStatus(data.status === "error" ? "error" : hours > 28 ? "warning" : "ok");
        } catch {
            setStatus("error");
        }
    }, []);

    useEffect(() => {
        let active = true;
        const run = async () => {
            if (!active) return;
            await checkStatus();
        };
        void run();

        const onCronUpdated = () => {
            if (active) void checkStatus();
        };
        window.addEventListener("gestao:cron-updated", onCronUpdated);
        return () => {
            active = false;
            window.removeEventListener("gestao:cron-updated", onCronUpdated);
        };
    }, [checkStatus]);

    const badgeClass =
        status === "ok"
            ? "badge-success"
            : status === "warning"
                ? "badge-warning"
                : status === "error"
                    ? "badge-danger"
                    : "badge-neutral";

    return (
        <button
            type="button"
            onClick={onOpenDetails}
            className={`badge ${badgeClass}`}
            style={{ cursor: onOpenDetails ? "pointer" : "default" }}
            title={lastExec ? `Última rotina: ${formatDateTimeBR(lastExec)}` : "Status do banco e rotinas"}
        >
            {status === "loading" ? (
                <RefreshCw size={12} className="spin-anim" />
            ) : status === "ok" ? (
                <CheckCircle2 size={12} />
            ) : status === "warning" ? (
                <Activity size={12} />
            ) : (
                <AlertCircle size={12} />
            )}
            <span>
                {status === "loading"
                    ? "Verificando..."
                    : status === "ok"
                        ? "Sistema Online"
                        : status === "warning"
                            ? "Rotina Pendente"
                            : "Atenção Sistema"}
            </span>
        </button>
    );
}
