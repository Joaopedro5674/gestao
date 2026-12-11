"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
    LayoutDashboard,
    Building2,
    Banknote,
    Landmark,
    Calendar,
    FileSpreadsheet,
    Eye,
    EyeOff,
    LogOut,
    RefreshCw,
    ShieldCheck,
    Search,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useApp } from "@/context/AppContext";
import BottomNav from "./BottomNav";
import CommandPalette from "./CommandPalette";
import styles from "./AppShell.module.css";

const NAV_ITEMS = [
    { label: "Início", href: "/", icon: LayoutDashboard },
    { label: "Imóveis", href: "/properties", icon: Building2 },
    { label: "Empréstimos", href: "/loans", icon: Banknote },
    { label: "Capital", href: "/capital", icon: Landmark },
    { label: "Calendário", href: "/calendar", icon: Calendar },
    { label: "Planilha", href: "/spreadsheet", icon: FileSpreadsheet },
];

export default function AppShell({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const { user, signOut } = useAuth();
    const { syncStatus, loading, hideValues, toggleHideValues, refreshData } = useApp();
    const [paletteOpen, setPaletteOpen] = useState(false);

    // Atalho global Ctrl+K / Cmd+K para Busca Rápida e Comandos
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
                e.preventDefault();
                setPaletteOpen((prev) => !prev);
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, []);

    if (pathname === "/auth" || !user) {
        return <main>{children}</main>;
    }

    const isSyncing = syncStatus === "syncing" || (syncStatus === "idle" && loading);
    const syncColor =
        syncStatus === "error"
            ? "var(--danger)"
            : isSyncing
                ? "var(--warning)"
                : "var(--success)";

    return (
        <div className={styles.shell}>
            <aside className={styles.sidebar} aria-label="Navegação principal">
                <div>
                    <Link href="/" className={styles.brand}>
                        <div className={styles.brandMark}>
                            <ShieldCheck size={20} strokeWidth={2.5} />
                        </div>
                        <div className={styles.brandText}>
                            <span className={styles.brandTitle}>Gestão Patrimonial</span>
                            <span className={styles.brandSub}>Obsidian Vault v2.5</span>
                        </div>
                    </Link>

                    <button
                        type="button"
                        onClick={() => setPaletteOpen(true)}
                        className={styles.syncPill}
                        style={{
                            width: "100%",
                            marginBottom: "1rem",
                            cursor: "pointer",
                            color: "var(--text-secondary)",
                        }}
                        title="Buscar cliente, imóvel, lote ou ação (Ctrl+K)"
                    >
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem" }}>
                            <Search size={14} />
                            <span>Busca rápida...</span>
                        </span>
                        <kbd
                            className="mono"
                            style={{
                                fontSize: "0.68rem",
                                padding: "1px 5px",
                                borderRadius: 5,
                                border: "1px solid var(--border-default)",
                                color: "var(--text-muted)",
                            }}
                        >
                            Ctrl+K
                        </kbd>
                    </button>

                    <div className={styles.navGroupLabel}>Patrimônio</div>
                    <nav className={styles.navList}>
                        {NAV_ITEMS.map((item) => {
                            const Icon = item.icon;
                            const isActive =
                                item.href === "/"
                                    ? pathname === "/"
                                    : pathname === item.href || pathname.startsWith(`${item.href}/`);
                            return (
                                <Link
                                    key={item.href}
                                    href={item.href}
                                    aria-current={isActive ? "page" : undefined}
                                    className={`${styles.navLink} ${isActive ? styles.navLinkActive : ""}`}
                                >
                                    <Icon size={18} strokeWidth={isActive ? 2.4 : 1.9} />
                                    <span>{item.label}</span>
                                </Link>
                            );
                        })}
                    </nav>
                </div>

                <div className={styles.sidebarFooter}>
                    <div className={styles.syncPill}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem" }}>
                            <span className={styles.syncDot} style={{ background: syncColor }} />
                            <span>
                                {isSyncing ? "Sincronizando..." : syncStatus === "error" ? "Erro de sync" : "Sincronizado"}
                            </span>
                        </span>
                        <button
                            type="button"
                            onClick={() => void refreshData()}
                            disabled={isSyncing}
                            aria-label="Sincronizar dados"
                            title="Sincronizar agora"
                            style={{
                                cursor: isSyncing ? "not-allowed" : "pointer",
                                opacity: isSyncing ? 0.5 : 1,
                                color: "var(--text-muted)",
                                display: "flex",
                            }}
                        >
                            <RefreshCw size={14} className={isSyncing ? "spin-anim" : ""} />
                        </button>
                    </div>

                    <div className={styles.footerActions}>
                        <button
                            type="button"
                            onClick={toggleHideValues}
                            className={styles.footerBtn}
                            title={hideValues ? "Mostrar valores (Shift+H)" : "Ocultar valores (Shift+H)"}
                        >
                            {hideValues ? <EyeOff size={15} /> : <Eye size={15} />}
                            <span>{hideValues ? "Oculto" : "Visível"}</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => void signOut()}
                            className={`${styles.footerBtn} ${styles.footerBtnDanger}`}
                            title="Encerrar sessão"
                        >
                            <LogOut size={15} />
                            <span>Sair</span>
                        </button>
                    </div>
                </div>
            </aside>

            <main className={styles.content}>
                {/* Barra rápida móvel (garante acesso a Busca, Planilha, Privacidade, Sync e Sair em TODAS as rotas!) */}
                <div
                    className="hide-desktop"
                    style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "0.5rem",
                        padding: "calc(0.65rem + env(safe-area-inset-top)) 1rem 0.65rem",
                        borderBottom: "1px solid var(--border-subtle)",
                        background: "rgba(13, 16, 23, 0.92)",
                        backdropFilter: "blur(12px)",
                        WebkitBackdropFilter: "blur(12px)",
                        position: "sticky",
                        top: 0,
                        zIndex: 40,
                    }}
                >
                    <Link
                        href="/"
                        style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", fontWeight: 700, fontSize: "0.9rem" }}
                    >
                        <ShieldCheck size={18} className="text-accent" />
                        <span>Gestão</span>
                    </Link>
                    <div style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                        <button
                            type="button"
                            onClick={() => setPaletteOpen(true)}
                            className="btn btn-secondary btn-sm"
                            aria-label="Busca rápida e menu"
                            style={{ padding: "0.35rem 0.6rem" }}
                        >
                            <Search size={14} /> Menu
                        </button>
                        <button
                            type="button"
                            onClick={toggleHideValues}
                            className="btn btn-ghost btn-sm"
                            aria-label={hideValues ? "Mostrar valores" : "Ocultar valores"}
                            style={{ padding: "0.35rem 0.5rem" }}
                        >
                            {hideValues ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                        <button
                            type="button"
                            onClick={() => void refreshData()}
                            disabled={isSyncing}
                            className="btn btn-ghost btn-sm"
                            aria-label="Sincronizar"
                            style={{ padding: "0.35rem 0.5rem" }}
                        >
                            <RefreshCw size={15} className={isSyncing ? "spin-anim" : ""} />
                        </button>
                    </div>
                </div>
                {children}
            </main>

            <BottomNav />
            <CommandPalette isOpen={paletteOpen} onClose={() => setPaletteOpen(false)} />
        </div>
    );
}
