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
    CheckCircle2,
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
import { calcularVencimentoParcela, getLoanStatusSummary } from "@/utils/loanEngine";
import { getPaidRentAmount, getRentPaymentStatus } from "@/utils/propertyEngine";
import styles from "./calendar.module.css";

interface CalendarEvent {
    id: string;
    dateStr: string;
    category: "imovel" | "emprestimo" | "capital" | "gasto";
    title: string;
    subtitle: string;
    amount: number;
    isOutflow?: boolean;
    status: "pago" | "atrasado" | "pendente" | "info";
    isProjected?: boolean;
    href: string;
    quickPay?: () => Promise<void>;
}

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const STATUS_PRIORITY: Record<CalendarEvent["status"], number> = {
    atrasado: 0,
    pendente: 1,
    info: 2,
    pago: 3,
};

export default function CalendarPage() {
    const {
        imoveis,
        imoveisPagamentos,
        imoveisGastos,
        emprestimos,
        emprestimosMeses,
        emprestimosAmortizacoes,
        nisCalendar,
        capitalSummary,
        loading,
        hideValues,
        receberPagamento,
        pagarParcelaJuros,
    } = useApp();

    const nowBrt = getNowBRT();
    const todayStr = nowBrt.dateStr;

    const [currentYm, setCurrentYm] = useState(nowBrt.yearMonth);
    const [selectedDateStr, setSelectedDateStr] = useState<string>(todayStr);
    const [viewMode, setViewMode] = useState<"day" | "month">("day");
    const [categoryFilter, setCategoryFilter] = useState<"all" | "imovel" | "emprestimo" | "capital" | "gasto">("all");
    const [hidePaid, setHidePaid] = useState(false);
    const [nisOpen, setNisOpen] = useState(false);
    const [busyEventId, setBusyEventId] = useState<string | null>(null);

    const [viewYear, viewMonth] = currentYm.split("-").map(Number);

    const monthEvents = useMemo<CalendarEvent[]>(() => {
        const events: CalendarEvent[] = [];
        const imoveisMap = new Map(imoveis.map((i) => [i.id, i]));
        const emprestimosMap = new Map(emprestimos.map((e) => [e.id, e]));

        // 1. Imóveis (pagos reais ou projeções futuras respeitando ativo + data_inicio_contrato)
        for (const im of imoveis) {
            const existingPayment = imoveisPagamentos.find(
                (p) => p.imovel_id === im.id && p.mes_referencia.slice(0, 7) === currentYm
            );
            const contractStartYm = im.data_inicio_contrato?.slice(0, 7) || null;

            if (existingPayment) {
                // Imóvel inativo só exibe se já foi pago neste mês (não polui vencidos/a receber)
                if (!im.ativo && existingPayment.status !== "pago") continue;

                const check = getRentPaymentStatus(existingPayment, im.dia_pagamento, currentYm, todayStr);
                const isPaid = check.status === "pago";
                const val = isPaid ? getPaidRentAmount(existingPayment, im) : roundMoney(Number(im.valor_aluguel));

                events.push({
                    id: `rent-${existingPayment.id}`,
                    dateStr: check.dueDateStr,
                    category: "imovel",
                    title: im.nome,
                    subtitle: `${im.cliente_nome || "Inquilino"} · Aluguel`,
                    amount: val,
                    status: check.status,
                    href: `/properties/${im.id}`,
                    quickPay: !isPaid ? () => receberPagamento(im.id, currentYm, { valor: val }) : undefined,
                });
            } else if (im.ativo && currentYm >= nowBrt.yearMonth && (!contractStartYm || currentYm >= contractStartYm)) {
                const dueDateStr = getSafeDueDateStr(viewYear, viewMonth, im.dia_pagamento || 10);
                const val = roundMoney(Number(im.valor_aluguel));
                events.push({
                    id: `rent-proj-${im.id}-${currentYm}`,
                    dateStr: dueDateStr,
                    category: "imovel",
                    title: im.nome,
                    subtitle: `${im.cliente_nome || "Inquilino"} · Aluguel previsto`,
                    amount: val,
                    status: dueDateStr < todayStr ? "atrasado" : "pendente",
                    isProjected: true,
                    href: `/properties/${im.id}`,
                    quickPay: () => receberPagamento(im.id, currentYm, { valor: val }),
                });
            }
        }

        // 1b. Gastos de imóveis do mês (saídas de caixa!)
        for (const g of imoveisGastos) {
            if (g.mes_ref.slice(0, 7) !== currentYm) continue;
            const im = imoveisMap.get(g.imovel_id);
            events.push({
                id: `exp-${g.id}`,
                dateStr: g.mes_ref.slice(0, 10),
                category: "gasto",
                title: `${im?.nome || "Imóvel"} — ${g.descricao}`,
                subtitle: `Despesa · ${g.categoria || "Manutenção"}`,
                amount: roundMoney(Number(g.valor) || 0),
                isOutflow: true,
                status: "info",
                href: `/properties/${g.imovel_id}`,
            });
        }

        // 2. Parcelas mensais / retiradas NIS
        for (const m of emprestimosMeses) {
            const emp = emprestimosMap.get(m.emprestimo_id);
            if (!emp) continue;
            if (emp.status === "pago" && !m.pago) continue;

            const dueDateObj = calcularVencimentoParcela(emp, m.mes_referencia, nisCalendar, m.data_vencimento);
            const dueDateStr = formatLocalDateISO(dueDateObj);
            if (!dueDateStr.startsWith(currentYm)) continue;

            const isPaid = m.pago || emp.status === "pago";
            const status: CalendarEvent["status"] = isPaid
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
                quickPay: !isPaid ? () => pagarParcelaJuros(m.id) : undefined,
            });
        }

        // 3. Quitação final de empréstimos Comuns (usando saldo devedor real pós-amortizações e juros antecipados!)
        for (const emp of emprestimos) {
            if (emp.tipo === "cartao" || !emp.data_fim) continue;
            const dueDateStr = emp.data_fim.slice(0, 10);
            if (!dueDateStr.startsWith(currentYm)) continue;

            const summary = getLoanStatusSummary(emp, emprestimosMeses, nisCalendar, todayStr, emprestimosAmortizacoes);
            // Em Juros Mensais ou Antecipados, as parcelas/juros já são contabilizados separadamente (evita duplicar juros na quitação!)
            const valorFinal =
                emp.cobranca_mensal || emp.juros_antecipados
                    ? emp.status === "pago"
                        ? roundMoney(Math.max(0, Number(emp.valor_emprestado || 0) - summary.totalAmortizado))
                        : summary.principalRestante
                    : emp.status === "pago"
                        ? summary.totalContractAmount
                        : summary.remainingAmount;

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
                subtitle: emp.juros_antecipados
                    ? "Devolução Principal (Juros Antecipados)"
                    : emp.cobranca_mensal
                        ? "Devolução do Principal"
                        : "Quitação Empréstimo",
                amount: valorFinal,
                status,
                href: `/loans/${emp.id}`,
            });
        }

        // 4. Marcos fiscais de Capital: IOF 0% (+30d) e quedas de faixa de IR (+181d, +361d, +721d)
        for (const lot of capitalSummary?.lots || []) {
            if (lot.tax_regime === "STANDARD") {
                const iofZeroDate = addDaysYmd(lot.deposit_date, 30);
                if (iofZeroDate.startsWith(currentYm)) {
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
            }
            if (lot.tax_regime !== "EXEMPT") {
                const irMilestones: Array<[number, string]> = [
                    [181, "IR cai p/ 20%"],
                    [361, "IR cai p/ 17,5%"],
                    [721, "IR cai p/ 15% (mín.)"],
                ];
                for (const [days, label] of irMilestones) {
                    const mDate = addDaysYmd(lot.deposit_date, days);
                    if (!mDate.startsWith(currentYm)) continue;
                    events.push({
                        id: `cap-ir-${days}-${lot.lot_id}`,
                        dateStr: mDate,
                        category: "capital",
                        title: `${lot.bank_name} — ${label}`,
                        subtitle: `${lot.product_name} · Aporte ${formatDateBR(lot.deposit_date)}`,
                        amount: lot.net_balance,
                        status: "info",
                        href: "/capital",
                    });
                }
            }
            if (lot.maturity_date && lot.maturity_date.startsWith(currentYm)) {
                events.push({
                    id: `cap-mat-${lot.lot_id}`,
                    dateStr: lot.maturity_date,
                    category: "capital",
                    title: `${lot.bank_name} — Vencimento RDB (${lot.product_name})`,
                    subtitle: `Reaplicação automática · Aporte ${formatDateBR(lot.deposit_date)}`,
                    amount: lot.net_balance,
                    status: lot.maturity_date < todayStr ? "atrasado" : "pendente",
                    href: "/capital",
                });
            }
        }

        return events.sort(
            (a, b) => a.dateStr.localeCompare(b.dateStr) || STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status]
        );
    }, [
        imoveis,
        imoveisPagamentos,
        imoveisGastos,
        emprestimos,
        emprestimosMeses,
        emprestimosAmortizacoes,
        nisCalendar,
        capitalSummary,
        currentYm,
        viewYear,
        viewMonth,
        todayStr,
        nowBrt.yearMonth,
        receberPagamento,
        pagarParcelaJuros,
    ]);

    // CORRIGIDO P1: stats é calculado ANTES do filtro `hidePaid` para "Recebido no Mês" nunca zerar ao ocultar pagos!
    const categoryEvents = useMemo(() => {
        if (categoryFilter === "all") return monthEvents;
        return monthEvents.filter((ev) => ev.category === categoryFilter);
    }, [monthEvents, categoryFilter]);

    const filteredEvents = useMemo(() => {
        if (!hidePaid) return categoryEvents;
        return categoryEvents.filter((ev) => ev.status !== "pago");
    }, [categoryEvents, hidePaid]);

    const stats = useMemo(() => {
        const cashIn = categoryEvents.filter((e) => e.category !== "capital" && !e.isOutflow);
        const cashOut = categoryEvents.filter((e) => e.isOutflow);
        const toReceive = roundMoney(
            cashIn.filter((e) => e.status === "pendente" || e.status === "atrasado").reduce((a, e) => a + e.amount, 0)
        );
        const received = roundMoney(
            cashIn.filter((e) => e.status === "pago").reduce((a, e) => a + e.amount, 0)
        );
        const expenses = roundMoney(cashOut.reduce((a, e) => a + e.amount, 0));
        const overdueItems = cashIn.filter((e) => e.status === "atrasado");
        const overdueAmount = roundMoney(overdueItems.reduce((a, e) => a + e.amount, 0));
        return { toReceive, received, expenses, overdueCount: overdueItems.length, overdueAmount };
    }, [categoryEvents]);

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
        setSelectedDateStr(nextYm === nowBrt.yearMonth ? todayStr : `${nextYm}-01`);
    };

    const goToday = () => {
        setCurrentYm(nowBrt.yearMonth);
        setSelectedDateStr(todayStr);
    };

    const daysInMonth = getDaysInMonth(viewYear, viewMonth);
    // CORRIGIDO: imune a fuso local / horário de verão
    const firstWeekday = new Date(Date.UTC(viewYear, viewMonth - 1, 1)).getUTCDay();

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
                    <input
                        type="month"
                        value={currentYm}
                        onChange={(e) => {
                            if (/^\d{4}-\d{2}$/.test(e.target.value)) {
                                setCurrentYm(e.target.value);
                                setSelectedDateStr(e.target.value === nowBrt.yearMonth ? todayStr : `${e.target.value}-01`);
                            }
                        }}
                        className="input mono"
                        aria-label="Ir para mês/ano"
                        style={{ width: "auto", minWidth: 185, padding: "0.4rem 0.65rem", fontSize: "0.82rem" }}
                    />
                    <button type="button" onClick={() => setNisOpen(true)} className="btn btn-secondary btn-sm">
                        <Settings2 size={15} /> Configurar NIS
                    </button>
                    <button type="button" onClick={goToday} className="btn btn-primary btn-sm">
                        Hoje
                    </button>
                </div>
            </header>

            <section className="grid-kpi" style={{ marginBottom: "1.25rem" }}>
                <div className="kpi-card">
                    <span className="kpi-label">A Receber ({formatMonthYearBR(currentYm).split(" ")[0]})</span>
                    <span className="kpi-value text-warning">{formatBRL(stats.toReceive, { hide: hideValues })}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Recebido no Mês</span>
                    <span className="kpi-value text-success">{formatBRL(stats.received, { hide: hideValues })}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Saídas / Gastos</span>
                    <span className={`kpi-value ${stats.expenses > 0 ? "text-danger" : "text-secondary"}`}>
                        {formatBRL(stats.expenses, { hide: hideValues })}
                    </span>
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
                    {(
                        [
                            ["all", "Todos"],
                            ["imovel", "Aluguéis"],
                            ["emprestimo", "Empréstimos"],
                            ["gasto", "Gastos"],
                            ["capital", "Capital (IOF/IR)"],
                        ] as const
                    ).map(([key, label]) => (
                        <button
                            key={key}
                            type="button"
                            onClick={() => setCategoryFilter(key)}
                            className={`filter-pill ${categoryFilter === key ? "filter-pill-active" : ""}`}
                        >
                            {label}
                        </button>
                    ))}
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", fontSize: "0.82rem", color: "var(--text-secondary)", cursor: "pointer" }}>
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
                            style={{ padding: "0.35rem 0.65rem", fontSize: "0.78rem" }}
                        >
                            <Grid size={13} /> Dia
                        </button>
                        <button
                            type="button"
                            onClick={() => setViewMode("month")}
                            className={`tab-btn ${viewMode === "month" ? "tab-btn-active" : ""}`}
                            style={{ padding: "0.35rem 0.65rem", fontSize: "0.78rem" }}
                        >
                            <List size={13} /> Mês inteiro
                        </button>
                    </div>
                </div>
            </div>

            <div className={styles.layoutGrid}>
                {/* Grade Mensal */}
                <div className="card">
                    <div className={styles.monthBar}>
                        <button type="button" onClick={() => changeMonth(-1)} className="btn btn-ghost btn-sm" aria-label="Mês anterior">
                            <ChevronLeft size={18} />
                        </button>
                        <h2 style={{ fontSize: "1.05rem" }}>{formatMonthYearBR(currentYm)}</h2>
                        <button type="button" onClick={() => changeMonth(1)} className="btn btn-ghost btn-sm" aria-label="Próximo mês">
                            <ChevronRight size={18} />
                        </button>
                    </div>

                    <div className={styles.weekdays}>
                        {WEEKDAYS.map((w) => (
                            <div key={w} className={styles.weekday}>{w}</div>
                        ))}
                    </div>

                    <div className={styles.daysGrid}>
                        {Array.from({ length: firstWeekday }).map((_, idx) => (
                            <div key={`empty-${idx}`} className={styles.dayEmpty} />
                        ))}

                        {Array.from({ length: daysInMonth }, (_, idx) => {
                            const dayNum = idx + 1;
                            const dStr = `${currentYm}-${String(dayNum).padStart(2, "0")}`;
                            const dayEvs = eventsByDate.get(dStr) || [];
                            const isToday = dStr === todayStr;
                            const isSelected = dStr === selectedDateStr;

                            return (
                                <button
                                    key={dStr}
                                    type="button"
                                    onClick={() => {
                                        setSelectedDateStr(dStr);
                                        setViewMode("day");
                                    }}
                                    className={`${styles.dayCell} ${isToday ? styles.dayToday : ""} ${isSelected ? styles.daySelected : ""}`}
                                >
                                    <span className={`${styles.dayNum} mono`}>{dayNum}</span>
                                    {dayEvs.length > 0 && (
                                        <div className={styles.dotsRow}>
                                            {dayEvs.slice(0, 3).map((ev) => (
                                                <span
                                                    key={ev.id}
                                                    className={styles.dot}
                                                    style={{
                                                        background:
                                                            ev.status === "atrasado"
                                                                ? "var(--danger)"
                                                                : ev.status === "pendente"
                                                                    ? "var(--warning)"
                                                                    : ev.status === "pago"
                                                                        ? "var(--success)"
                                                                        : ev.isOutflow
                                                                            ? "var(--danger)"
                                                                            : "var(--info)",
                                                    }}
                                                />
                                            ))}
                                            {dayEvs.length > 3 && (
                                                <span style={{ fontSize: "0.62rem", color: "var(--text-muted)", fontWeight: 700 }}>
                                                    +{dayEvs.length - 3}
                                                </span>
                                            )}
                                        </div>
                                    )}
                                </button>
                            );
                        })}
                    </div>
                </div>

                {/* Painel Lateral de Eventos */}
                <div className="card" style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                        <div>
                            <div className="kpi-label">
                                {viewMode === "month" ? "Agenda do Mês" : "Agenda do Dia"}
                            </div>
                            <h3 style={{ fontSize: "1rem", marginTop: "0.15rem" }}>
                                {viewMode === "month"
                                    ? formatMonthYearBR(currentYm)
                                    : formatDateBR(selectedDateStr)}
                            </h3>
                        </div>
                        <span className="badge badge-neutral mono">{displayedEvents.length}</span>
                    </div>

                    {displayedEvents.length === 0 ? (
                        <div className="empty-state" style={{ padding: "2rem 1rem" }}>
                            <div className="empty-state-icon"><CalendarIcon size={20} /></div>
                            <div style={{ fontWeight: 600 }}>Sem eventos</div>
                            <p style={{ fontSize: "0.82rem" }}>Nenhum vencimento ou marco fiscal nesta seleção.</p>
                        </div>
                    ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: "0.55rem", maxHeight: 540, overflowY: "auto" }}>
                            {displayedEvents.map((ev) => {
                                const badgeClass =
                                    ev.status === "pago"
                                        ? "badge-success"
                                        : ev.status === "atrasado"
                                            ? "badge-danger"
                                            : ev.status === "pendente"
                                                ? "badge-warning"
                                                : ev.isOutflow
                                                    ? "badge-danger"
                                                    : "badge-info";

                                // CORRIGIDO P1: vencido projetado exibe "Atrasado", não "Previsto" vermelho!
                                const statusLabel =
                                    ev.status === "atrasado"
                                        ? "Atrasado"
                                        : ev.status === "pago"
                                            ? "Pago"
                                            : ev.isProjected
                                                ? "Previsto"
                                                : ev.isOutflow
                                                    ? "Saída"
                                                    : ev.status === "info"
                                                        ? "Marco Fiscal"
                                                        : "Pendente";

                                return (
                                    <div
                                        key={ev.id}
                                        className="card-subtle"
                                        style={{
                                            display: "flex",
                                            alignItems: "center",
                                            justifyContent: "space-between",
                                            gap: "0.6rem",
                                            borderColor:
                                                ev.status === "atrasado"
                                                    ? "var(--danger-border)"
                                                    : ev.status === "pago"
                                                        ? "var(--success-border)"
                                                        : "var(--border-subtle)",
                                        }}
                                    >
                                        <Link href={ev.href} style={{ minWidth: 0, flex: 1 }}>
                                            <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                                                <span className={`badge ${badgeClass}`}>{statusLabel}</span>
                                                {viewMode === "month" && (
                                                    <span className="mono text-muted" style={{ fontSize: "0.72rem" }}>
                                                        {formatDateBR(ev.dateStr)}
                                                    </span>
                                                )}
                                            </div>
                                            <div style={{ fontWeight: 600, fontSize: "0.88rem", marginTop: "0.25rem" }}>{ev.title}</div>
                                            <div style={{ fontSize: "0.76rem", color: "var(--text-secondary)" }}>{ev.subtitle}</div>
                                        </Link>

                                        <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", flexShrink: 0 }}>
                                            <span
                                                className={`mono ${ev.isOutflow ? "text-danger" : ev.status === "pago" ? "text-success" : "text-primary"}`}
                                                style={{ fontWeight: 700, fontSize: "0.86rem" }}
                                            >
                                                {ev.isOutflow ? "-" : ""}
                                                {formatBRL(ev.amount, { hide: hideValues })}
                                            </span>
                                            {ev.quickPay && (
                                                <button
                                                    type="button"
                                                    disabled={busyEventId !== null}
                                                    onClick={async () => {
                                                        setBusyEventId(ev.id);
                                                        try {
                                                            await ev.quickPay?.();
                                                        } catch {
                                                            // Toast já exibido
                                                        } finally {
                                                            setBusyEventId(null);
                                                        }
                                                    }}
                                                    className="btn btn-success btn-sm"
                                                    title="Confirmar pagamento agora"
                                                    style={{ padding: "0.3rem 0.5rem" }}
                                                >
                                                    <CheckCircle2 size={14} />
                                                </button>
                                            )}
                                            <Link href={ev.href} className="btn btn-ghost btn-sm" style={{ padding: "0.25rem" }}>
                                                <ArrowUpRight size={14} />
                                            </Link>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>

            <NisCalendarModal isOpen={nisOpen} onClose={() => setNisOpen(false)} />
        </div>
    );
}
