"use client";

import { useEffect, useRef } from "react";
import { supabase } from "@/lib/supabaseClient";
import { authFetch } from "@/lib/authFetch";
import { useAuth } from "@/context/AuthContext";

/**
 * Executa verificação única por sessão autenticada: se o último cron tiver mais de 26h,
 * dispara keep-alive autenticado.
 * CORRIGIDO (StrictMode): marca hasCheckedRef apenas quando o timer realmente dispara.
 */
export default function SystemHealthCheck() {
    const { user } = useAuth();
    const checkedUserIdRef = useRef<string | null>(null);

    useEffect(() => {
        if (!user) {
            checkedUserIdRef.current = null;
            return;
        }
        if (checkedUserIdRef.current === user.id) return;

        let cancelled = false;
        const timer = setTimeout(async () => {
            if (cancelled) return;
            checkedUserIdRef.current = user.id;

            try {
                const { data, error } = await supabase
                    .from("cron_logs")
                    .select("executed_at")
                    .order("executed_at", { ascending: false })
                    .limit(1)
                    .maybeSingle();

                if (error || cancelled) return;

                const lastExec = data?.executed_at ? new Date(data.executed_at).getTime() : 0;
                const hoursSince = Number.isFinite(lastExec) && lastExec > 0
                    ? (Date.now() - lastExec) / (1000 * 60 * 60)
                    : Infinity;

                if (hoursSince > 26) {
                    const res = await authFetch("/api/cron/keep-alive?type=fallback");
                    if (res.ok && typeof window !== "undefined") {
                        window.dispatchEvent(new CustomEvent("gestao:cron-updated"));
                    }
                }
            } catch {
                // Silent background safeguard
            }
        }, 4000);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [user]);

    return null;
}
