"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
    Calendar as CalendarIcon,
    ChevronLeft,
    ChevronRight,
    ArrowUpRight,
    Settings2,
    List,
    Grid,
} from "lucide-react";
import { useApp } from "@/context/AppContext";
import NisCalendarModal from "@/components/NisCalendarModal";
import {
    addDaysYmd,
    addMonthsYm,
    formatDateBR,
    formatLocalDateISO,
    formatMonthYearBR,
    getDaysInMonth,
    getNowBRT,
    getSafeDueDateStr,
} from "@/utils/dateBrt";
import { formatBRL, roundMoney } from "@/utils/formatters";
import { calcularVencimentoParcela } from "@/utils/loanEngine";
import { getRentPaymentStatus } from "@/utils/propertyEngine";
import styles from "./calendar.module.css";

interface CalendarEvent {
    id: string;
    dateStr: string; // YYYY-MM-DD
    category: "imovel" | "emprestimo" | "capital";
    title: string;
    subtitle: string;
    amount: number;
    status: "pago" | "atrasado" | "pendente" | "info";
    isProjected?: boolean;
    href: string;
}

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

export default function CalendarPage() {
    const {
        imoveis,
        imoveisPagamentos,
        emprestimos,
        emprestimosMeses,
        nisCalendar,
        capitalSummary,
        loading,
        hideValues,
    } = useApp();

    const nowBrt = getNowBRT();
    const todayStr = nowBrt.dateStr;

    const [currentYm, setCurrentYm] = useState(nowBrt.yearMonth);
    const [selectedDateStr, setSelectedDateStr] = useState<string>(todayStr);
    const [viewMode, setViewMode] = useState<"day" | "month">("day");
    const [categoryFilter, setCategoryFilter] = useState<"all" | "imovel" | "emprestimo" | "capital">("all");
    const [hidePaid, setHidePaid] = useState(false);
    const [nisOpen, setNisOpen] = useState(false);

    const [viewYear, viewMonth] = currentYm.split("-").map(Number);

    // Eventos completos do mês visualizado (incluindo projeção de aluguéis futuros + Capital IOF!)
    const monthEvents = useMemo<CalendarEvent[]>(() => {
        const events: CalendarEvent[] = [];

        // 1. Imóveis — usa pagamentos reais OU projeta recorrência para meses futuros de imóveis ativos
        for (const im of imoveis) {
            const existingPayment = imoveisPagamentos.find(
                (p) => p.imovel_id === im.id && p.mes_referencia.slice(0, 7) === currentYm
            );

            if (!im.ativo && !existingPayment) continue;

            if (existingPayment) {
                const check = getRentPaymentStatus(existingPayment, im.dia_pagamento, currentYm, todayStr);
                const isPaid = check.status === "pago";
                const val = isPaid && Number(existingPayment.valor) > 0
                    ? Number(existingPayment.valor)
                    : Number(im.valor_aluguel);

                events.push({
                    id: `rent-${existingPayment.id}`,
                    dateStr: check.dueDateStr,
                    category: "imovel",
                    title: im.nome,
                    subtitle: `${im.cliente_nome || "Inquilino"} · Aluguel`,
                    amount: roundMoney(val),
                    status: check.status,
                    href: `/properties/${im.id}`,
                });
            } else if (im.ativo && currentYm >= nowBrt.yearMonth) {
                // Projeção virtual para meses futuros (antes o calendário ficava vazio!)
                const dueDateStr = getSafeDueDateStr(viewYear, viewMonth, im.dia_pagamento || 10);
                events.push({
                    id: `rent-proj-${im.id}-${currentYm}`,
                    dateStr: dueDateStr,
                    category: "imovel",
                    title: im.nome,
                    subtitle: `${im.cliente_nome || "Inquilino"} · Aluguel previsto`,
                    amount: roundMoney(Number(im.valor_aluguel)),
                    status: dueDateStr < todayStr ? "atrasado" : "pendente",
                    isProjected: true,
                    href: `/properties/${im.id}`,
                });
            }
        }

        // 2. Parcelas mensais / retiradas NIS de empréstimos
        for (const m of emprestimosMeses) {
            const emp = emprestimos.find((e) => e.id === m.emprestimo_id);
            if (!emp) continue;

            // Ignora parcelas órfãs não pagas de contratos já quitados
            if (emp.status === "pago" && !m.pago) continue;

            const dueDateObj = calcularVencimentoParcela(emp, m.mes_referencia, nisCalendar, m.data_vencimento);
            const dueDateStr = formatLocalDateISO(dueDateObj);
            if (!dueDateStr.startsWith(currentYm)) continue;

            const status: CalendarEvent["status"] =
                m.pago || emp.status === "pago"
                    ? "pago"
                    : dueDateStr < todayStr
                        ? "atrasado"
                        : "pendente";

            events.push({
                id: `loan-m-${m.id}`,
                dateStr: dueDateStr,
                category: "emprestimo",
                title: emp.cliente_nome,
                subtitle: emp.tipo === "cartao" ? `Retirada Cartão (NIS ${emp.cartao_final_nis})` : "Juros Mensal",
                amount: roundMoney(Number(m.valor_juros)),
                status,
                href: `/loans/${emp.id}`,
            });
        }

        // 3. Quitação final de empréstimos Comuns (sem dupla contagem em Cartão!)
        for (const emp of emprestimos) {
            if (emp.tipo === "cartao" || !emp.data_fim) continue;
            const dueDateStr = emp.data_fim.slice(0, 10);
            if (!dueDateStr.startsWith(currentYm)) continue;

            const valorFinal = emp.cobranca_mensal
                ? roundMoney(Number(emp.valor_emprestado))
                : roundMoney(Number(emp.valor_emprestado) + Number(emp.juros_total_contratado || 0));

            const status: CalendarEvent["status"] =
                emp.status === "pago"
                    ? "pago"
                    : dueDateStr < todayStr
                        ? "atrasado"
                        : "pendente";

            events.push({
                id: `loan-end-${emp.id}`,
                dateStr: dueDateStr,
                category: "emprestimo",
                title: emp.cliente_nome,
                subtitle: emp.cobranca_mensal ? "Devolução do Principal" : "Quitação Empréstimo",
                amount: valorFinal,
                status,
                href: `/loans/${emp.id}`,
            });
        }

        // 4. Datas em que lotes de Capital zeram IOF (dia +30 do aporte)
        for (const lot of capitalSummary?.lots || []) {
            if (lot.tax_regime !== "STANDARD") continue;
            const iofZeroDate = addDaysYmd(lot.deposit_date, 30);
            if (!iofZeroDate.startsWith(currentYm)) continue;

            events.push({
                id: `cap-iof-${lot.lot_id}`,
                dateStr: iofZeroDate,
                category: "capital",
                title: `${lot.bank_name} — IOF Zera (0%)`,
                subtitle: `${lot.product_name} · Aporte ${formatDateBR(lot.deposit_date)}`,
                amount: lot.net_balance,
                status: "info",
                href: "/capital",
            });
        }

        return events.sort((a, b) => a.dateStr.localeCompare(b.dateStr));
    }, [imoveis, imoveisPagamentos, emprestimos, emprestimosMeses, nisCalendar, capitalSummary, currentYm, viewYear, viewMonth, todayStr, nowBrt.yearMonth]);

    const filteredEvents = useMemo(() => {
        return monthEvents.filter((ev) => {
            if (categoryFilter !== "all" && ev.category !== categoryFilter) return false;
            if (hidePaid && ev.status === "pago") return false;
            return true;
        });
    }, [monthEvents, categoryFilter, hidePaid]);

    const stats = useMemo(() => {
        const cashEvents = filteredEvents.filter((e) => e.category !== "capital");
        const toReceive = roundMoney(
            cashEvents.filter((e) => e.status === "pendente" || e.status === "atrasado").reduce((a, e) => a + e.amount, 0)
        );
        const received = roundMoney(
            cashEvents.filter((e) => e.status === "pago").reduce((a, e) => a + e.amount, 0)
        );
        const overdueItems = cashEvents.filter((e) => e.status === "atrasado");
        const overdueAmount = roundMoney(overdueItems.reduce((a, e) => a + e.amount, 0));
        return { toReceive, received, overdueCount: overdueItems.length, overdueAmount };
    }, [filteredEvents]);

    const eventsByDate = useMemo(() => {
        const map = new Map<string, CalendarEvent[]>();
        for (const ev of filteredEvents) {
            const list = map.get(ev.dateStr) || [];
            list.push(ev);
            map.set(ev.dateStr, list);
        }
        return map;
    }, [filteredEvents]);

    const changeMonth = (delta: number) => {
        const nextYm = addMonthsYm(currentYm, delta);
        setCurrentYm(nextYm);
        // Sincroniza dia selecionado com o mês novo (hoje se voltar ao mês atual, ou dia 1)
        setSelectedDateStr(nextYm === nowBrt.yearMonth ? todayStr : `${nextYm}-01`);
    };

    const goToday = () => {
        setCurrentYm(nowBrt.yearMonth);
        setSelectedDateStr(todayStr);
    };

    const daysInMonth = getDaysInMonth(viewYear, viewMonth);
    const firstWeekday = new Date(viewYear, viewMonth - 1, 1).getDay();

    const displayedEvents =
        viewMode === "month"
            ? filteredEvents
            : eventsByDate.get(selectedDateStr) || [];

    if (loading) {
        return (
            <div className="page-shell">
                <div className="skeleton" style={{ height: 48, width: 220, marginBottom: 20 }} />
                <div className="skeleton" style={{ height: 380 }} />
            </div>
        );
    }

    return (
        <div className="page-shell">
            <header className="page-header">
                <div>
                    <div className="page-eyebrow">
                        <CalendarIcon size={13} />
                        <span>Agenda Financeira</span>
                    </div>
                    <h1>Calendário de Vencimentos</h1>
                </div>

                <div className="header-actions">
                    <button type="button" onClick={() => setNisOpen(true)} className="btn btn-secondary btn-sm">
                        <Settings2 size={15} /> Configurar NIS
                    </button>
                    <button type="button" onClick={goToday} className="btn btn-primary btn-sm">
                        Hoje
                    </button>
                </div>
            </header>

            {/* KPIs do Mês Visualizado */}
            <section className="grid-3" style={{ marginBottom: "1.25rem" }}>
                <div className="kpi-card">
                    <span className="kpi-label">A Receber ({formatMonthYearBR(currentYm).split(" ")[0]})</span>
                    <span className="kpi-value text-warning">{formatBRL(stats.toReceive, { hide: hideValues })}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Recebido no Mês</span>
                    <span className="kpi-value text-success">{formatBRL(stats.received, { hide: hideValues })}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Vencidos ({stats.overdueCount})</span>
                    <span className={`kpi-value ${stats.overdueCount > 0 ? "text-danger" : "text-success"}`}>
                        {formatBRL(stats.overdueAmount, { hide: hideValues })}
                    </span>
                </div>
            </section>

            {/* Filtros */}
            <div
                style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "0.75rem",
                    marginBottom: "1.25rem",
                }}
            >
                <div className="filter-pills">
                    <button
                        type="button"
                        onClick={() => setCategoryFilter("all")}
                        className={`filter-pill ${categoryFilter === "all" ? "filter-pill-active" : ""}`}
                    >
                        Todos
                    </button>
                    <button
                        type="button"
                        onClick={() => setCategoryFilter("imovel")}
                        className={`filter-pill ${categoryFilter === "imovel" ? "filter-pill-active" : ""}`}
                    >
                        Imóveis
                    </button>
                    <button
                        type="button"
                        onClick={() => setCategoryFilter("emprestimo")}
                        className={`filter-pill ${categoryFilter === "emprestimo" ? "filter-pill-active" : ""}`}
                    >
                        Empréstimos
                    </button>
                    <button
                        type="button"
                        onClick={() => setCategoryFilter("capital")}
                        className={`filter-pill ${categoryFilter === "capital" ? "filter-pill-active" : ""}`}
                    >
                        Capital (IOF)
                    </button>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
                    <label
                        style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.4rem",
                            fontSize: "0.82rem",
                            color: "var(--text-secondary)",
                            cursor: "pointer",
                        }}
                    >
                        <input
                            type="checkbox"
                            checked={hidePaid}
                            onChange={(e) => setHidePaid(e.target.checked)}
                        />
                        Ocultar pagos
                    </label>

                    <div className="tabs-bar" style={{ padding: "0.2rem" }}>
                        <button
                            type="button"
                            onClick={() => setViewMode("day")}
                            className={`tab-btn ${viewMode === "day" ? "tab-btn-active" : ""}`}
                            style={{ padding: "0.4rem 0.7rem", fontSize: "0.78rem" }}
                        >
                            <Grid size={14} /> Dia
                        </button>
                        <button
                            type="button"
                            onClick={() => setViewMode("month")}
                            className={`tab-btn ${viewMode === "month" ? "tab-btn-active" : ""}`}
                            style={{ padding: "0.4rem 0.7rem", fontSize: "0.78rem" }}
                        >
                            <List size={14} /> Mês
                        </button>
                    </div>
                </div>
            </div>

            {/* Grade Mensal + Lista Interativa */}
            <div className={styles.layoutGrid}>
                <div className={styles.calendarCard}>
                    <div className={styles.monthBar}>
                        <button
                            type="button"
                            onClick={() => changeMonth(-1)}
                            className="btn btn-secondary btn-icon"
                            aria-label="Mês anterior"
                        >
                            <ChevronLeft size={18} />
                        </button>
                        <span className={styles.monthTitle}>{formatMonthYearBR(currentYm)}</span>
                        <button
                            type="button"
                            onClick={() => changeMonth(1)}
                            className="btn btn-secondary btn-icon"
                            aria-label="Próximo mês"
                        >
                            <ChevronRight size={18} />
                        </button>
                    </div>

                    <div className={styles.weekdays}>
                        {WEEKDAYS.map((w) => (
                            <div key={w} className={styles.weekday}>
                                {w}
                            </div>
                        ))}
                    </div>

                    <div className={styles.daysGrid}>
                        {Array.from({ length: firstWeekday }).map((_, idx) => (
                            <div key={`empty-${idx}`} className={styles.dayEmpty} />
                        ))}

                        {Array.from({ length: daysInMonth }, (_, idx) => {
                            const day = idx + 1;
                            const dateStr = `${currentYm}-${String(day).padStart(2, "0")}`;
                            const dayEvs = eventsByDate.get(dateStr) || [];
                            const isToday = dateStr === todayStr;
                            const isSelected = dateStr === selectedDateStr && viewMode === "day";

                            return (
                                <button
                                    key={dateStr}
                                    type="button"
                                    onClick={() => {
                                        setSelectedDateStr(dateStr);
                                        setViewMode("day");
                                    }}
                                    className={`${styles.dayCell} ${isToday ? styles.dayToday : ""} ${isSelected ? styles.daySelected : ""}`}
                                >
                                    <span className={styles.dayNum}>{day}</span>
                                    <div className={styles.dotsRow}>
                                        {dayEvs.slice(0, 3).map((ev) => (
                                            <span
                                                key={ev.id}
                                                className={`${styles.dot} ${
                                                    ev.status === "atrasado"
                                                        ? styles.dotOverdue
                                                        : ev.status === "pago"
                                                            ? styles.dotPaid
                                                            : ev.category === "capital"
                                                                ? styles.dotCapital
                                                                : styles.dotPending
                                                }`}
                                            />
                                        ))}
                                        {dayEvs.length > 3 && (
                                            <span className={styles.dotMore}>+{dayEvs.length - 3}</span>
                                        )}
                                    </div>
                                </button>
                            );
                        })}
                    </div>

                    {/* Legenda */}
                    <div
                        style={{
                            display: "flex",
                            flexWrap: "wrap",
                            gap: "0.9rem",
                            marginTop: "1rem",
                            paddingTop: "0.85rem",
                            borderTop: "1px solid var(--border-subtle)",
                            fontSize: "0.74rem",
                            color: "var(--text-secondary)",
                        }}
                    >
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                            <span className={`${styles.dot} ${styles.dotOverdue}`} /> Atrasado
                        </span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                            <span className={`${styles.dot} ${styles.dotPending}`} /> Pendente / Previsto
                        </span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                            <span className={`${styles.dot} ${styles.dotPaid}`} /> Pago
                        </span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                            <span className={`${styles.dot} ${styles.dotCapital}`} /> IOF Zerando
                        </span>
                    </div>
                </div>

                {/* Painel de Eventos */}
                <aside className={styles.eventsPanel}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                        <div>
                            <h2 style={{ fontSize: "1rem" }}>
                                {viewMode === "month"
                                    ? `Todos de ${formatMonthYearBR(currentYm)}`
                                    : `Eventos em ${formatDateBR(selectedDateStr)}`}
                            </h2>
                            <p style={{ fontSize: "0.78rem" }}>
                                {displayedEvents.length} registro(s) — clique para gerenciar
                            </p>
                        </div>
                    </div>

                    {displayedEvents.length === 0 ? (
                        <div className="empty-state" style={{ padding: "2rem 1rem" }}>
                            <div className="empty-state-icon">
                                <CalendarIcon size={20} />
                            </div>
                            <div style={{ fontWeight: 600, fontSize: "0.9rem" }}>Nenhum evento nesta data</div>
                            <p style={{ fontSize: "0.8rem" }}>
                                Selecione outro dia na grade ou alterne para visão &ldquo;Mês&rdquo;.
                            </p>
                        </div>
                    ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: "0.55rem" }}>
                            {displayedEvents.map((ev) => (
                                <Link key={ev.id} href={ev.href} className={styles.eventItem}>
                                    <div style={{ minWidth: 0, flex: 1 }}>
                                        <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                                            <span
                                                className={`badge ${
                                                    ev.status === "pago"
                                                        ? "badge-success"
                                                        : ev.status === "atrasado"
                                                            ? "badge-danger"
                                                            : ev.status === "info"
                                                                ? "badge-info"
                                                                : "badge-warning"
                                                }`}
                                            >
                                                {ev.isProjected
                                                    ? "Previsto"
                                                    : ev.status === "pago"
                                                        ? "Pago"
                                                        : ev.status === "atrasado"
                                                            ? "Atrasado"
                                                            : ev.status === "info"
                                                                ? "Capital"
                                                                : "Pendente"}
                                            </span>
                                            {viewMode === "month" && (
                                                <span className="mono text-muted" style={{ fontSize: "0.74rem" }}>
                                                    {formatDateBR(ev.dateStr)}
                                                </span>
                                            )}
                                        </div>
                                        <div style={{ fontWeight: 700, fontSize: "0.92rem", marginTop: "0.3rem" }}>
                                            {ev.title}
                                        </div>
                                        <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                                            {ev.subtitle}
                                        </div>
                                    </div>

                                    <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
                                        <span className="mono" style={{ fontWeight: 700, fontSize: "0.9rem" }}>
                                            {formatBRL(ev.amount, { hide: hideValues })}
                                        </span>
                                        <ArrowUpRight size={15} className="text-muted" />
                                    </div>
                                </Link>
                            ))}
                        </div>
                    )}
                </aside>
            </div>

            <NisCalendarModal isOpen={nisOpen} onClose={() => setNisOpen(false)} />
        </div>
    );
}
