"use client";

import { useEffect, useRef } from "react";
import { supabase } from "@/lib/supabaseClient";
import { authFetch } from "@/lib/authFetch";
import { useAuth } from "@/context/AuthContext";

/**
 * Executa verificação única por sessão autenticada: se o último cron tiver mais de 26h,
 * dispara keep-alive autenticado (sem race condition e sem requisições anônimas).
 */
export default function SystemHealthCheck() {
    const { user } = useAuth();
    const hasCheckedRef = useRef(false);

    useEffect(() => {
        if (!user || hasCheckedRef.current) return;
        hasCheckedRef.current = true;

        const timer = setTimeout(async () => {
            try {
                const { data, error } = await supabase
                    .from("cron_logs")
                    .select("executed_at")
                    .order("executed_at", { ascending: false })
                    .limit(1)
                    .maybeSingle();

                if (error) return;

                const lastExec = data?.executed_at ? new Date(data.executed_at).getTime() : 0;
                const hoursSince = (Date.now() - lastExec) / (1000 * 60 * 60);

                if (!lastExec || hoursSince > 26) {
                    await authFetch("/api/cron/keep-alive?type=fallback");
                }
            } catch {
                // Silent background safeguard
            }
        }, 4000);

        return () => clearTimeout(timer);
    }, [user]);

    return null;
}
