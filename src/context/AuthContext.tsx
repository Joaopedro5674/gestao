"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { User, Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabaseClient";
import { useRouter, usePathname } from "next/navigation";

interface AuthContextType {
    user: User | null;
    session: Session | null;
    loading: boolean;
    signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
    user: null,
    session: null,
    loading: true,
    signOut: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
    const [user, setUser] = useState<User | null>(null);
    const [session, setSession] = useState<Session | null>(null);
    const [loading, setLoading] = useState(true);
    const router = useRouter();
    const pathname = usePathname();

    // 1. Subscription única na montagem (não recria a cada troca de rota)
    useEffect(() => {
        let active = true;

        const initSession = async () => {
            try {
                const { data: { session: initialSession } } = await supabase.auth.getSession();
                if (!active) return;
                setSession(initialSession);
                setUser(initialSession?.user ?? null);
            } catch (err) {
                console.error("Auth init error:", err);
            } finally {
                if (active) setLoading(false);
            }
        };

        initSession();

        const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
            if (!active) return;
            setSession(nextSession);
            setUser(nextSession?.user ?? null);
            setLoading(false);
        });

        return () => {
            active = false;
            subscription.unsubscribe();
        };
    }, []);

    // 2. Redirecionamento reativo sem flash de conteúdo protegido
    useEffect(() => {
        if (loading) return;

        if (!user && pathname !== "/auth") {
            router.replace("/auth");
        } else if (user && pathname === "/auth") {
            router.replace("/");
        }
    }, [loading, user, pathname, router]);

    const signOut = async () => {
        await supabase.auth.signOut();
        setSession(null);
        setUser(null);
        router.replace("/auth");
    };

    const isRedirectingToAuth = !loading && !user && pathname !== "/auth";

    if (loading || isRedirectingToAuth) {
        return (
            <div className="auth-boot-screen">
                <div className="auth-boot-spinner" aria-label="Verificando acesso" />
                <span className="auth-boot-label">Carregando ambiente seguro...</span>
            </div>
        );
    }

    return (
        <AuthContext.Provider value={{ user, session, loading, signOut }}>
            {children}
        </AuthContext.Provider>
    );
}

export const useAuth = () => useContext(AuthContext);
