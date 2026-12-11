"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { User, Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabaseClient";
import { useRouter, usePathname } from "next/navigation";

interface AuthContextType {
    user: User | null;
    session: Session | null;
    loading: boolean;
    isPasswordRecovery: boolean;
    clearPasswordRecovery: () => void;
    signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
    user: null,
    session: null,
    loading: true,
    isPasswordRecovery: false,
    clearPasswordRecovery: () => {},
    signOut: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
    const [user, setUser] = useState<User | null>(null);
    const [session, setSession] = useState<Session | null>(null);
    const [loading, setLoading] = useState(true);
    const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
    const router = useRouter();
    const pathname = usePathname();

    useEffect(() => {
        let active = true;
        let authEventReceived = false;

        // Detecta hash de recuperação na URL antes do evento disparar
        if (typeof window !== "undefined" && window.location.hash.includes("type=recovery")) {
            setIsPasswordRecovery(true);
        }

        const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
            if (!active) return;
            authEventReceived = true;
            if (event === "PASSWORD_RECOVERY") {
                setIsPasswordRecovery(true);
            } else if (event === "SIGNED_OUT") {
                setIsPasswordRecovery(false);
            }
            setSession(nextSession);
            setUser(nextSession?.user ?? null);
            setLoading(false);
        });

        // Guarda de segurança: impede travamento infinito em "Carregando ambiente seguro..." se o Web Lock do Supabase atrasar em reload/PWA
        const safetyTimer = setTimeout(() => {
            if (active && !authEventReceived) {
                setLoading(false);
            }
        }, 5000);

        const initSession = async () => {
            try {
                const sessionResult = await Promise.race([
                    supabase.auth.getSession(),
                    new Promise<null>((resolve) => setTimeout(() => resolve(null), 4500)),
                ]);
                if (!active || authEventReceived) return;
                if (sessionResult && "data" in sessionResult) {
                    const initialSession = sessionResult.data.session;
                    setSession(initialSession);
                    setUser(initialSession?.user ?? null);
                }
            } catch (err) {
                console.error("Auth init error:", err);
            } finally {
                if (active && !authEventReceived) setLoading(false);
            }
        };

        void initSession();

        return () => {
            active = false;
            clearTimeout(safetyTimer);
            subscription.unsubscribe();
        };
    }, []);

    useEffect(() => {
        if (loading) return;

        if (isPasswordRecovery) {
            if (pathname !== "/auth") {
                router.replace("/auth");
            }
            return;
        }

        if (!user && pathname !== "/auth") {
            router.replace("/auth");
        } else if (user && pathname === "/auth") {
            router.replace("/");
        }
    }, [loading, user, pathname, isPasswordRecovery, router]);

    const clearPasswordRecovery = useCallback(() => {
        setIsPasswordRecovery(false);
    }, []);

    const signOut = useCallback(async () => {
        try {
            await supabase.auth.signOut();
        } catch (err) {
            console.warn("SignOut warning:", err);
        } finally {
            setIsPasswordRecovery(false);
            setSession(null);
            setUser(null);
            router.replace("/auth");
        }
    }, [router]);

    const value = useMemo(
        () => ({
            user,
            session,
            loading,
            isPasswordRecovery,
            clearPasswordRecovery,
            signOut,
        }),
        [user, session, loading, isPasswordRecovery, clearPasswordRecovery, signOut]
    );

    const isRedirectingToAuth = !loading && !user && pathname !== "/auth";
    const isRedirectingToHome = !loading && Boolean(user) && !isPasswordRecovery && pathname === "/auth";

    if (loading || isRedirectingToAuth || isRedirectingToHome) {
        return (
            <div className="auth-boot-screen">
                <div className="auth-boot-spinner" aria-label="Verificando acesso" />
                <span className="auth-boot-label">Carregando ambiente seguro...</span>
            </div>
        );
    }

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
