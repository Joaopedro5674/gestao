"use client";

import React from "react";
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
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useApp } from "@/context/AppContext";
import BottomNav from "./BottomNav";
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
    const { syncStatus, hideValues, toggleHideValues, refreshData } = useApp();

    // Em /auth ou sem usuário autenticado, não renderiza Sidebar nem BottomNav
    if (pathname === "/auth" || !user) {
        return <main>{children}</main>;
    }

    const isSyncing = syncStatus === "syncing";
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
                            <span className={styles.brandSub}>Obsidian Vault</span>
                        </div>
                    </Link>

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
                            aria-label="Sincronizar dados"
                            title="Sincronizar agora"
                            style={{ cursor: "pointer", color: "var(--text-muted)", display: "flex" }}
                        >
                            <RefreshCw size={14} className={isSyncing ? "spin-anim" : ""} />
                        </button>
                    </div>

                    <div className={styles.footerActions}>
                        <button
                            type="button"
                            onClick={toggleHideValues}
                            className={styles.footerBtn}
                            title={hideValues ? "Mostrar valores" : "Ocultar valores"}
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

            <main className={styles.content}>{children}</main>

            <BottomNav />
        </div>
    );
}
