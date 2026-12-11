"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
    Search,
    Building2,
    Banknote,
    Landmark,
    FileSpreadsheet,
    Calendar,
    LayoutDashboard,
    Eye,
    EyeOff,
    RefreshCw,
    LogOut,
    Plus,
} from "lucide-react";
import Modal from "./ui/Modal";
import { useApp } from "@/context/AppContext";
import { useAuth } from "@/context/AuthContext";
import { formatBRL, normalizeSearch } from "@/utils/formatters";
import { formatDateBR } from "@/utils/dateBrt";

interface CommandPaletteProps {
    isOpen: boolean;
    onClose: () => void;
}

export default function CommandPalette({ isOpen, onClose }: CommandPaletteProps) {
    if (!isOpen) return null;
    return <CommandPaletteInner onClose={onClose} />;
}

function CommandPaletteInner({ onClose }: { onClose: () => void }) {
    const router = useRouter();
    const { signOut } = useAuth();
    const { imoveis, emprestimos, capitalSummary, hideValues, toggleHideValues, refreshData } = useApp();
    const [query, setQuery] = useState("");

    const q = normalizeSearch(query);

    const results = useMemo(() => {
        const navActions = [
            { id: "nav-home", label: "Início (Dashboard)", sub: "Visão consolidada do patrimônio", href: "/", icon: LayoutDashboard },
            { id: "nav-props", label: "Imóveis & Aluguéis", sub: "Carteira imobiliária", href: "/properties", icon: Building2 },
            { id: "nav-new-prop", label: "+ Novo Imóvel", sub: "Cadastrar imóvel e contrato", href: "/properties/new", icon: Plus },
            { id: "nav-loans", label: "Empréstimos & Cartão NIS", sub: "Gestão de contratos e juros", href: "/loans", icon: Banknote },
            { id: "nav-new-loan", label: "+ Novo Empréstimo", sub: "Comum, Antecipado, Mensal ou Cartão", href: "/loans/new", icon: Plus },
            { id: "nav-capital", label: "Capital & Renda Fixa CDI", sub: "Lotes, resgates, conciliação e máquina do tempo", href: "/capital", icon: Landmark },
            { id: "nav-calendar", label: "Calendário Financeiro", sub: "Vencimentos e fluxo do mês", href: "/calendar", icon: Calendar },
            { id: "nav-sheet", label: "Planilha & Exportação Excel/CSV", sub: "Tabelas completas e IRPF", href: "/spreadsheet", icon: FileSpreadsheet },
        ].filter((item) => !q || normalizeSearch(`${item.label} ${item.sub}`).includes(q));

        const matchedProps = imoveis
            .filter((im) => !q || normalizeSearch(`${im.nome} ${im.cliente_nome || ""} ${im.endereco || ""}`).includes(q))
            .slice(0, 6);

        const matchedLoans = emprestimos
            .filter((e) => !q || normalizeSearch(`${e.cliente_nome} ${e.numero_cheque || ""} ${e.observacoes || ""}`).includes(q))
            .slice(0, 6);

        const matchedLots = (capitalSummary?.lots || [])
            .filter((l) => !q || normalizeSearch(`${l.bank_name} ${l.product_name} ${l.notes || ""}`).includes(q))
            .slice(0, 5);

        return { navActions, matchedProps, matchedLoans, matchedLots };
    }, [q, imoveis, emprestimos, capitalSummary]);

    const go = (href: string) => {
        onClose();
        router.push(href);
    };

    return (
        <Modal
            isOpen
            onClose={onClose}
            title="Busca Rápida & Comandos"
            subtitle="Encontre clientes, imóveis, lotes ou ações rápidas"
            size="md"
        >
            <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
                <div style={{ position: "relative" }}>
                    <Search
                        size={16}
                        style={{
                            position: "absolute",
                            left: "0.9rem",
                            top: "50%",
                            transform: "translateY(-50%)",
                            color: "var(--text-muted)",
                        }}
                    />
                    <input
                        type="text"
                        className="input"
                        placeholder="Buscar cliente, imóvel, banco..."
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        style={{ paddingLeft: "2.5rem" }}
                    />
                </div>

                {/* Ações rápidas do sistema (muito úteis no mobile!) */}
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                    <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                            toggleHideValues();
                            onClose();
                        }}
                    >
                        {hideValues ? <Eye size={14} /> : <EyeOff size={14} />}
                        {hideValues ? "Mostrar Valores" : "Ocultar Valores"}
                    </button>
                    <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                            void refreshData();
                            onClose();
                        }}
                    >
                        <RefreshCw size={14} /> Sincronizar
                    </button>
                    <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => {
                            onClose();
                            void signOut();
                        }}
                    >
                        <LogOut size={14} /> Sair
                    </button>
                </div>

                {results.matchedProps.length > 0 && (
                    <div>
                        <div className="label" style={{ marginBottom: "0.4rem" }}>Imóveis</div>
                        <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                            {results.matchedProps.map((im) => (
                                <button
                                    key={im.id}
                                    type="button"
                                    onClick={() => go(`/properties/${im.id}`)}
                                    className="card-subtle"
                                    style={{
                                        display: "flex",
                                        alignItems: "center",
                                        justifyContent: "space-between",
                                        padding: "0.6rem 0.8rem",
                                        cursor: "pointer",
                                        textAlign: "left",
                                        width: "100%",
                                    }}
                                >
                                    <div>
                                        <div style={{ fontWeight: 600, fontSize: "0.86rem" }}>{im.nome}</div>
                                        <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                                            {im.cliente_nome || "Sem inquilino"} · Dia {im.dia_pagamento}
                                        </div>
                                    </div>
                                    <span className="num text-success" style={{ fontWeight: 700, fontSize: "0.84rem" }}>
                                        {formatBRL(im.valor_aluguel, { hide: hideValues })}
                                    </span>
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                {results.matchedLoans.length > 0 && (
                    <div>
                        <div className="label" style={{ marginBottom: "0.4rem" }}>Empréstimos</div>
                        <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                            {results.matchedLoans.map((e) => (
                                <button
                                    key={e.id}
                                    type="button"
                                    onClick={() => go(`/loans/${e.id}`)}
                                    className="card-subtle"
                                    style={{
                                        display: "flex",
                                        alignItems: "center",
                                        justifyContent: "space-between",
                                        padding: "0.6rem 0.8rem",
                                        cursor: "pointer",
                                        textAlign: "left",
                                        width: "100%",
                                    }}
                                >
                                    <div>
                                        <div style={{ fontWeight: 600, fontSize: "0.86rem" }}>{e.cliente_nome}</div>
                                        <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                                            {e.status === "pago" ? "Quitado" : "Ativo"} ·{" "}
                                            {e.tipo === "cartao"
                                                ? "Cartão NIS"
                                                : e.juros_antecipados
                                                    ? "Juros Antecipados"
                                                    : e.cobranca_mensal
                                                        ? "Juros Mensais"
                                                        : "Comum"}
                                        </div>
                                    </div>
                                    <span className="num" style={{ fontWeight: 700, fontSize: "0.84rem" }}>
                                        {formatBRL(e.valor_emprestado, { hide: hideValues })}
                                    </span>
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                {results.matchedLots.length > 0 && (
                    <div>
                        <div className="label" style={{ marginBottom: "0.4rem" }}>Capital (Lotes Ativos)</div>
                        <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                            {results.matchedLots.map((l) => (
                                <button
                                    key={l.lot_id}
                                    type="button"
                                    onClick={() => go("/capital")}
                                    className="card-subtle"
                                    style={{
                                        display: "flex",
                                        alignItems: "center",
                                        justifyContent: "space-between",
                                        padding: "0.6rem 0.8rem",
                                        cursor: "pointer",
                                        textAlign: "left",
                                        width: "100%",
                                    }}
                                >
                                    <div>
                                        <div style={{ fontWeight: 600, fontSize: "0.86rem" }}>
                                            {l.bank_name} — {l.product_name}
                                        </div>
                                        <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                                            {String(l.cdi_multiplier_pct).replace(".", ",")}% CDI · Aporte {formatDateBR(l.deposit_date)}
                                        </div>
                                    </div>
                                    <span className="num text-accent" style={{ fontWeight: 700, fontSize: "0.84rem" }}>
                                        {formatBRL(l.net_balance, { hide: hideValues })}
                                    </span>
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                {results.navActions.length > 0 && (
                    <div>
                        <div className="label" style={{ marginBottom: "0.4rem" }}>Navegação & Atalhos</div>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "0.4rem" }}>
                            {results.navActions.map((nav) => {
                                const Icon = nav.icon;
                                return (
                                    <button
                                        key={nav.id}
                                        type="button"
                                        onClick={() => go(nav.href)}
                                        className="card-subtle"
                                        style={{
                                            display: "flex",
                                            alignItems: "center",
                                            gap: "0.6rem",
                                            padding: "0.6rem 0.75rem",
                                            cursor: "pointer",
                                            textAlign: "left",
                                        }}
                                    >
                                        <Icon size={16} className="text-accent" />
                                        <div style={{ minWidth: 0 }}>
                                            <div style={{ fontWeight: 600, fontSize: "0.82rem" }}>{nav.label}</div>
                                            <div style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>{nav.sub}</div>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}
            </div>
        </Modal>
    );
}
