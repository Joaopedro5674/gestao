"use client";

import React, { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { formatDateTimeBR } from "@/utils/dateBrt";
import { Activity, AlertCircle, CheckCircle2, RefreshCw } from "lucide-react";

interface SystemStatusProps {
    onOpenDetails?: () => void;
}

export default function SystemStatus({ onOpenDetails }: SystemStatusProps) {
    const [status, setStatus] = useState<"loading" | "ok" | "warning" | "error">("loading");
    const [lastExec, setLastExec] = useState<string | null>(null);

    useEffect(() => {
        let active = true;

        const run = async () => {
            try {
                const { data, error } = await supabase
                    .from("cron_logs")
                    .select("executed_at, status")
                    .order("executed_at", { ascending: false })
                    .limit(1)
                    .maybeSingle();

                if (!active) return;

                if (error) {
                    setStatus("error");
                    return;
                }
                if (!data) {
                    setStatus("warning");
                    setLastExec(null);
                    return;
                }
                setLastExec(data.executed_at);
                const hours = (Date.now() - new Date(data.executed_at).getTime()) / (1000 * 60 * 60);
                setStatus(data.status === "error" ? "error" : hours > 28 ? "warning" : "ok");
            } catch {
                if (active) setStatus("error");
            }
        };

        void run();
        return () => {
            active = false;
        };
    }, []);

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
