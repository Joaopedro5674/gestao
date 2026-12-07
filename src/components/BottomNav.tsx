"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, Building2, Banknote, Calendar, Landmark } from "lucide-react";
import styles from "./BottomNav.module.css";

const MOBILE_NAV_ITEMS = [
    { label: "Início", href: "/", icon: LayoutDashboard },
    { label: "Imóveis", href: "/properties", icon: Building2 },
    { label: "Empréstimos", href: "/loans", icon: Banknote },
    { label: "Capital", href: "/capital", icon: Landmark },
    { label: "Calendário", href: "/calendar", icon: Calendar },
];

export default function BottomNav() {
    const pathname = usePathname();

    return (
        <nav className={styles.nav} aria-label="Navegação inferior">
            {MOBILE_NAV_ITEMS.map((item) => {
                const isActive =
                    item.href === "/"
                        ? pathname === "/"
                        : pathname === item.href || pathname.startsWith(`${item.href}/`);
                const Icon = item.icon;

                return (
                    <Link
                        key={item.href}
                        href={item.href}
                        aria-current={isActive ? "page" : undefined}
                        className={`${styles.item} ${isActive ? styles.itemActive : ""}`}
                    >
                        <Icon className={styles.icon} strokeWidth={isActive ? 2.4 : 1.9} />
                        <span>{item.label}</span>
                    </Link>
                );
            })}
        </nav>
    );
}
