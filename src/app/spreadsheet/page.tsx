"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
    ArrowLeft,
    Download,
    Search,
    Building2,
    Banknote,
    Landmark,
    Receipt,
    FileSpreadsheet,
} from "lucide-react";
import { useApp } from "@/context/AppContext";
import { useFinancialData } from "@/hooks/useFinancialData";
import { useToast } from "@/components/ToastProvider";
import { formatMonthYearBR, getNowBRT } from "@/utils/dateBrt";
import { formatBRL, normalizeSearch, roundMoney } from "@/utils/formatters";

type SheetTab = "rentals" | "expenses" | "loans" | "capital";

export default function SpreadsheetPage() {
    const { hideValues, capitalLoading, imoveis } = useApp();
    const { loading, spreadsheet } = useFinancialData();
    const { showToast } = useToast();

    const nowBrt = getNowBRT();
    const [activeTab, setActiveTab] = useState<SheetTab>("rentals");

    // Filtros independentes por aba (CORRIGIDO P0: filtros de uma aba nunca mais esvaziam outras abas no Excel!)
    const [rentalSearch, setRentalSearch] = useState("");
    const [selectedYear, setSelectedYear] = useState<string>("ALL");
    const [selectedMonth, setSelectedMonth] = useState<string>("ALL");
    const [selectedPropertyId, setSelectedPropertyId] = useState<string>("ALL");
    const [rentalStatus, setRentalStatus] = useState<string>("ALL");

    const [expenseSearch, setExpenseSearch] = useState("");
    const [loanSearch, setLoanSearch] = useState("");
    const [loanStatus, setLoanStatus] = useState<string>("ALL");
    const [onlyActiveLoans, setOnlyActiveLoans] = useState(false);
    const [capitalSearch, setCapitalSearch] = useState("");

    const availableYears = useMemo(() => {
        const yrs = new Set<string>([String(nowBrt.year)]);
        spreadsheet.availableMonths.forEach((ym) => yrs.add(ym.slice(0, 4)));
        return Array.from(yrs).sort((a, b) => b.localeCompare(a));
    }, [spreadsheet.availableMonths, nowBrt.year]);

    const filteredAvailableMonths = useMemo(() => {
        if (selectedYear === "ALL") return spreadsheet.availableMonths;
        return spreadsheet.availableMonths.filter((ym) => ym.startsWith(`${selectedYear}-`));
    }, [spreadsheet.availableMonths, selectedYear]);

    const filteredRentals = useMemo(() => {
        const q = normalizeSearch(rentalSearch);
        return spreadsheet.rentals.filter((r) => {
            if (selectedYear !== "ALL" && !r.monthRef.startsWith(`${selectedYear}-`)) return false;
            if (selectedMonth !== "ALL" && r.monthRef !== selectedMonth) return false;
            if (selectedPropertyId !== "ALL" && r.propertyId !== selectedPropertyId) return false;
            if (rentalStatus !== "ALL" && r.status !== rentalStatus) return false;
            if (q && !normalizeSearch(`${r.propertyName} ${r.tenantName}`).includes(q)) return false;
            return true;
        });
    }, [spreadsheet.rentals, selectedYear, selectedMonth, selectedPropertyId, rentalStatus, rentalSearch]);

    const filteredExpenses = useMemo(() => {
        const q = normalizeSearch(expenseSearch);
        return spreadsheet.expenses.filter((g) => {
            if (selectedYear !== "ALL" && !g.monthRef.startsWith(`${selectedYear}-`)) return false;
            if (selectedPropertyId !== "ALL" && g.propertyId !== selectedPropertyId) return false;
            if (q && !normalizeSearch(`${g.propertyName} ${g.category} ${g.description}`).includes(q)) return false;
            return true;
        });
    }, [spreadsheet.expenses, selectedYear, selectedPropertyId, expenseSearch]);

    const filteredLoans = useMemo(() => {
        const q = normalizeSearch(loanSearch);
        return spreadsheet.loans.filter((l) => {
            if (onlyActiveLoans && l.status === "Recebido") return false;
            if (loanStatus !== "ALL" && l.status !== loanStatus) return false;
            if (q && !normalizeSearch(`${l.clientName} ${l.modality}`).includes(q)) return false;
            return true;
        });
    }, [spreadsheet.loans, onlyActiveLoans, loanStatus, loanSearch]);

    const filteredCapital = useMemo(() => {
        const q = normalizeSearch(capitalSearch);
        return spreadsheet.capital.filter((c) => {
            if (q && !normalizeSearch(`${c.bankName} ${c.productName}`).includes(q)) return false;
            return true;
        });
    }, [spreadsheet.capital, capitalSearch]);

    const rentalTotals = useMemo(
        () => ({
            gross: roundMoney(filteredRentals.reduce((a, r) => a + (r.status === "Pago" ? r.rentValue : 0), 0)),
            expenses: roundMoney(filteredRentals.reduce((a, r) => a + r.expenses, 0)),
            net: roundMoney(filteredRentals.reduce((a, r) => a + r.netProfit, 0)),
        }),
        [filteredRentals]
    );

    const expenseTotals = useMemo(
        () => roundMoney(filteredExpenses.reduce((a, g) => a + g.amount, 0)),
        [filteredExpenses]
    );

    const loanTotals = useMemo(
        () => ({
            principal: roundMoney(filteredLoans.reduce((a, l) => a + l.principal, 0)),
            amortized: roundMoney(filteredLoans.reduce((a, l) => a + l.amortized, 0)),
            profit: roundMoney(filteredLoans.reduce((a, l) => a + l.interest, 0)),
            paid: roundMoney(filteredLoans.reduce((a, l) => a + l.paidAmount, 0)),
            remaining: roundMoney(filteredLoans.reduce((a, l) => a + l.remainingAmount, 0)),
        }),
        [filteredLoans]
    );

    const capitalTotals = useMemo(
        () => ({
            principal: roundMoney(filteredCapital.reduce((a, c) => a + c.principal, 0)),
            gross: roundMoney(filteredCapital.reduce((a, c) => a + c.grossBalance, 0)),
            taxes: roundMoney(filteredCapital.reduce((a, c) => a + c.iofAmount + c.irAmount, 0)),
            net: roundMoney(filteredCapital.reduce((a, c) => a + c.netBalance, 0)),
            yieldNet: roundMoney(filteredCapital.reduce((a, c) => a + c.netYield, 0)),
        }),
        [filteredCapital]
    );

    const handleExportExcel = async () => {
        try {
            const { exportToExcel } = await import("@/utils/exportUtils");
            exportToExcel(
                [
                    {
                        name: "Aluguéis",
                        headers: ["Imóvel", "Inquilino", "Competência", "Aluguel (R$)", "Gastos (R$)", "Lucro Líquido (R$)", "Status", "Recebido Em"],
                        data: filteredRentals.map((r) => ({
                            Imóvel: r.propertyName,
                            Inquilino: r.tenantName,
                            Competência: r.monthLabel,
                            "Aluguel (R$)": r.rentValue,
                            "Gastos (R$)": r.expenses,
                            "Lucro Líquido (R$)": r.netProfit,
                            Status: r.status,
                            "Recebido Em": r.paidDate || "—",
                        })),
                    },
                    {
                        name: "Gastos Imóveis",
                        headers: ["Imóvel", "Competência", "Categoria", "Descrição", "Valor (R$)"],
                        data: filteredExpenses.map((g) => ({
                            Imóvel: g.propertyName,
                            Competência: g.monthLabel,
                            Categoria: g.category,
                            Descrição: g.description,
                            "Valor (R$)": g.amount,
                        })),
                    },
                    {
                        name: "Empréstimos",
                        headers: ["Cliente", "Modalidade", "Principal (R$)", "Abatido (R$)", "Taxa %", "Lucro (R$)", "Total Contrato (R$)", "Já Recebido (R$)", "Saldo Restante (R$)", "Início", "Vencimento", "Status", "Recebido Em"],
                        data: filteredLoans.map((l) => ({
                            Cliente: l.clientName,
                            Modalidade: l.modality,
                            "Principal (R$)": l.principal,
                            "Abatido (R$)": l.amortized,
                            "Taxa %": l.rate,
                            "Lucro (R$)": l.interest,
                            "Total Contrato (R$)": l.total,
                            "Já Recebido (R$)": l.paidAmount,
                            "Saldo Restante (R$)": l.remainingAmount,
                            Início: l.startDate,
                            Vencimento: l.dueDate,
                            Status: l.status,
                            "Recebido Em": l.paidDate || "—",
                        })),
                    },
                    {
                        name: "Capital",
                        headers: ["Instituição", "Produto", "Aporte", "% CDI", "Principal (R$)", "Saldo Bruto (R$)", "IOF (R$)", "IR (R$)", "Saldo Líquido (R$)", "Lucro Líquido (R$)"],
                        data: filteredCapital.map((c) => ({
                            Instituição: c.bankName,
                            Produto: c.productName,
                            Aporte: c.depositDate,
                            "% CDI": c.cdiPct,
                            "Principal (R$)": c.principal,
                            "Saldo Bruto (R$)": c.grossBalance,
                            "IOF (R$)": c.iofAmount,
                            "IR (R$)": c.irAmount,
                            "Saldo Líquido (R$)": c.netBalance,
                            "Lucro Líquido (R$)": c.netYield,
                        })),
                    },
                ],
                `planilha-patrimonial-${nowBrt.dateStr}.xlsx`
            );
            showToast("Planilha Excel (.xlsx) com 4 abas exportada!", "success");
        } catch {
            showToast("Erro ao exportar planilha Excel.", "error");
        }
    };

    const handleExportCurrentCsv = async () => {
        try {
            const { exportToCSV } = await import("@/utils/exportUtils");
            let ok = false;
            if (activeTab === "rentals") {
                ok = exportToCSV(
                    filteredRentals.map((r) => ({
                        Imóvel: r.propertyName,
                        Inquilino: r.tenantName,
                        Competência: r.monthLabel,
                        "Aluguel (R$)": r.rentValue,
                        "Gastos (R$)": r.expenses,
                        "Lucro Líquido (R$)": r.netProfit,
                        Status: r.status,
                        "Recebido Em": r.paidDate || "",
                    })),
                    `alugueis-${nowBrt.dateStr}.csv`
                );
            } else if (activeTab === "expenses") {
                ok = exportToCSV(
                    filteredExpenses.map((g) => ({
                        Imóvel: g.propertyName,
                        Competência: g.monthLabel,
                        Categoria: g.category,
                        Descrição: g.description,
                        "Valor (R$)": g.amount,
                    })),
                    `gastos-imoveis-${nowBrt.dateStr}.csv`
                );
            } else if (activeTab === "loans") {
                ok = exportToCSV(
                    filteredLoans.map((l) => ({
                        Cliente: l.clientName,
                        Modalidade: l.modality,
                        "Principal (R$)": l.principal,
                        "Abatido (R$)": l.amortized,
                        "Taxa %": l.rate,
                        "Lucro (R$)": l.interest,
                        "Total Contrato (R$)": l.total,
                        "Já Recebido (R$)": l.paidAmount,
                        "Saldo Restante (R$)": l.remainingAmount,
                        Início: l.startDate,
                        Vencimento: l.dueDate,
                        Status: l.status,
                        "Recebido Em": l.paidDate || "",
                    })),
                    `emprestimos-${nowBrt.dateStr}.csv`
                );
            } else {
                ok = exportToCSV(
                    filteredCapital.map((c) => ({
                        Instituição: c.bankName,
                        Produto: c.productName,
                        Aporte: c.depositDate,
                        "% CDI": c.cdiPct,
                        "Principal (R$)": c.principal,
                        "Saldo Bruto (R$)": c.grossBalance,
                        "IOF (R$)": c.iofAmount,
                        "IR (R$)": c.irAmount,
                        "Saldo Líquido (R$)": c.netBalance,
                        "Lucro Líquido (R$)": c.netYield,
                    })),
                    `capital-${nowBrt.dateStr}.csv`
                );
            }

            if (ok) showToast("Arquivo CSV exportado!", "success");
            else showToast("Nenhum registro na aba atual para exportar.", "info");
        } catch {
            showToast("Erro ao exportar CSV.", "error");
        }
    };

    if (loading) {
        return (
            <div className="page-shell">
                <div className="skeleton" style={{ height: 48, width: 260, marginBottom: 20 }} />
                <div className="skeleton" style={{ height: 320 }} />
            </div>
        );
    }

    const activeSearch =
        activeTab === "rentals"
            ? rentalSearch
            : activeTab === "expenses"
                ? expenseSearch
                : activeTab === "loans"
                    ? loanSearch
                    : capitalSearch;

    const setActiveSearch = (val: string) => {
        if (activeTab === "rentals") setRentalSearch(val);
        else if (activeTab === "expenses") setExpenseSearch(val);
        else if (activeTab === "loans") setLoanSearch(val);
        else setCapitalSearch(val);
    };

    return (
        <div className="page-shell">
            <header className="page-header">
                <div>
                    <div style={{ marginBottom: "0.4rem" }}>
                        <Link
                            href="/"
                            style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "0.35rem",
                                fontSize: "0.8rem",
                                color: "var(--text-secondary)",
                            }}
                        >
                            <ArrowLeft size={14} /> Voltar ao Dashboard
                        </Link>
                    </div>
                    <div className="page-eyebrow">
                        <FileSpreadsheet size={13} />
                        <span>Consolidação Contábil & IRPF</span>
                    </div>
                    <h1>Planilha Geral</h1>
                </div>

                <div className="header-actions">
                    <button type="button" onClick={() => void handleExportCurrentCsv()} className="btn btn-secondary">
                        <Download size={16} /> CSV da Aba
                    </button>
                    <button type="button" onClick={() => void handleExportExcel()} className="btn btn-success">
                        <Download size={16} /> Excel Completo (.xlsx)
                    </button>
                </div>
            </header>

            {/* Abas + Filtros independentes */}
            <div
                style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "0.85rem",
                    marginBottom: "1.25rem",
                }}
            >
                <div className="tabs-bar">
                    <button type="button" onClick={() => setActiveTab("rentals")} className={`tab-btn ${activeTab === "rentals" ? "tab-btn-active" : ""}`}>
                        <Building2 size={15} /> Aluguéis ({filteredRentals.length})
                    </button>
                    <button type="button" onClick={() => setActiveTab("expenses")} className={`tab-btn ${activeTab === "expenses" ? "tab-btn-active" : ""}`}>
                        <Receipt size={15} /> Gastos ({filteredExpenses.length})
                    </button>
                    <button type="button" onClick={() => setActiveTab("loans")} className={`tab-btn ${activeTab === "loans" ? "tab-btn-active" : ""}`}>
                        <Banknote size={15} /> Empréstimos ({filteredLoans.length})
                    </button>
                    <button type="button" onClick={() => setActiveTab("capital")} className={`tab-btn ${activeTab === "capital" ? "tab-btn-active" : ""}`}>
                        <Landmark size={15} /> Capital ({filteredCapital.length})
                    </button>
                </div>

                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.55rem", alignItems: "center", flex: 1, justifyContent: "flex-end" }}>
                    <div className="search-wrap" style={{ maxWidth: 230 }}>
                        <Search size={15} className="search-icon" />
                        <input
                            type="text"
                            placeholder="Buscar nesta aba..."
                            value={activeSearch}
                            onChange={(e) => setActiveSearch(e.target.value)}
                            className="search-input"
                        />
                    </div>

                    {(activeTab === "rentals" || activeTab === "expenses") && (
                        <>
                            <select
                                value={selectedYear}
                                onChange={(e) => {
                                    const nextYear = e.target.value;
                                    setSelectedYear(nextYear);
                                    if (nextYear !== "ALL" && selectedMonth !== "ALL" && !selectedMonth.startsWith(`${nextYear}-`)) {
                                        setSelectedMonth("ALL");
                                    }
                                }}
                                className="select"
                                style={{ width: "auto", minWidth: 110 }}
                            >
                                <option value="ALL">Todos os anos</option>
                                {availableYears.map((yr) => (
                                    <option key={yr} value={yr}>{yr}</option>
                                ))}
                            </select>

                            <select value={selectedPropertyId} onChange={(e) => setSelectedPropertyId(e.target.value)} className="select" style={{ width: "auto", minWidth: 145 }}>
                                <option value="ALL">Todos os imóveis</option>
                                {imoveis.map((im) => (
                                    <option key={im.id} value={im.id}>{im.nome}</option>
                                ))}
                            </select>
                        </>
                    )}

                    {activeTab === "rentals" && (
                        <>
                            <select value={selectedMonth} onChange={(e) => setSelectedMonth(e.target.value)} className="select" style={{ width: "auto", minWidth: 145 }}>
                                <option value="ALL">Todos os meses</option>
                                {filteredAvailableMonths.map((ym) => (
                                    <option key={ym} value={ym}>{formatMonthYearBR(ym)}</option>
                                ))}
                            </select>
                            <select value={rentalStatus} onChange={(e) => setRentalStatus(e.target.value)} className="select" style={{ width: "auto", minWidth: 125 }}>
                                <option value="ALL">Todos os status</option>
                                <option value="Pago">Pago</option>
                                <option value="Pendente">Pendente</option>
                                <option value="Atrasado">Atrasado</option>
                                <option value="Somente Gasto">Somente Gasto</option>
                            </select>
                        </>
                    )}

                    {activeTab === "loans" && (
                        <>
                            <select value={loanStatus} onChange={(e) => setLoanStatus(e.target.value)} className="select" style={{ width: "auto", minWidth: 125 }}>
                                <option value="ALL">Todos os status</option>
                                <option value="Ativo">Ativo</option>
                                <option value="Atrasado">Atrasado</option>
                                <option value="Recebido">Recebido</option>
                            </select>
                            <label style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", fontSize: "0.82rem", color: "var(--text-secondary)", cursor: "pointer" }}>
                                <input
                                    type="checkbox"
                                    checked={onlyActiveLoans}
                                    onChange={(e) => {
                                        setOnlyActiveLoans(e.target.checked);
                                        if (e.target.checked && loanStatus === "Recebido") setLoanStatus("ALL");
                                    }}
                                />
                                Ocultar quitados
                            </label>
                        </>
                    )}
                </div>
            </div>

            {/* Tabelas por Aba */}
            {activeTab === "rentals" && (
                <div className="table-container">
                    <table className="data-table">
                        <thead>
                            <tr>
                                <th>Imóvel</th>
                                <th>Inquilino</th>
                                <th>Competência</th>
                                <th className="num">Aluguel</th>
                                <th className="num">Gastos</th>
                                <th className="num">Líquido</th>
                                <th>Status</th>
                                <th>Recebido Em</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredRentals.length === 0 ? (
                                <tr><td colSpan={8} style={{ textAlign: "center", padding: "2rem", color: "var(--text-muted)" }}>Nenhum registro de aluguel encontrado.</td></tr>
                            ) : (
                                filteredRentals.map((r) => (
                                    <tr key={r.id}>
                                        <td><Link href={`/properties/${r.propertyId}`} style={{ fontWeight: 600 }}>{r.propertyName}</Link></td>
                                        <td className="text-secondary">{r.tenantName}</td>
                                        <td>{r.monthLabel}</td>
                                        <td className="num">{formatBRL(r.rentValue, { hide: hideValues })}</td>
                                        <td className="num text-danger">{r.expenses > 0 ? `-${formatBRL(r.expenses, { hide: hideValues })}` : "—"}</td>
                                        <td className={`num ${r.netProfit < 0 ? "text-danger" : r.netProfit > 0 ? "text-success" : "text-secondary"}`} style={{ fontWeight: 700 }}>
                                            {formatBRL(r.netProfit, { hide: hideValues })}
                                        </td>
                                        <td>
                                            <span className={`badge ${r.status === "Pago" ? "badge-success" : r.status === "Atrasado" ? "badge-danger" : r.status === "Somente Gasto" ? "badge-neutral" : "badge-warning"}`}>
                                                {r.status}
                                            </span>
                                        </td>
                                        <td className="mono text-secondary">{r.paidDate || "—"}</td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                        {filteredRentals.length > 0 && (
                            <tfoot>
                                <tr style={{ fontWeight: 800, background: "rgba(255,255,255,0.03)" }}>
                                    <td colSpan={3}>
                                        Totais ({filteredRentals.length} {filteredRentals.length === 1 ? "linha" : "linhas"} · Aluguel Pago)
                                    </td>
                                    <td className="num text-success">{formatBRL(rentalTotals.gross, { hide: hideValues })}</td>
                                    <td className={`num ${rentalTotals.expenses > 0 ? "text-danger" : "text-secondary"}`}>
                                        {rentalTotals.expenses > 0 ? `-${formatBRL(rentalTotals.expenses, { hide: hideValues })}` : formatBRL(0, { hide: hideValues })}
                                    </td>
                                    <td className={`num ${rentalTotals.net < 0 ? "text-danger" : "text-success"}`}>{formatBRL(rentalTotals.net, { hide: hideValues })}</td>
                                    <td colSpan={2} />
                                </tr>
                            </tfoot>
                        )}
                    </table>
                </div>
            )}

            {activeTab === "expenses" && (
                <div className="table-container">
                    <table className="data-table">
                        <thead>
                            <tr>
                                <th>Imóvel</th>
                                <th>Competência</th>
                                <th>Categoria</th>
                                <th>Descrição</th>
                                <th className="num">Valor</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredExpenses.length === 0 ? (
                                <tr><td colSpan={5} style={{ textAlign: "center", padding: "2rem", color: "var(--text-muted)" }}>Nenhuma despesa registrada neste filtro.</td></tr>
                            ) : (
                                filteredExpenses.map((g) => (
                                    <tr key={g.id}>
                                        <td><Link href={`/properties/${g.propertyId}`} style={{ fontWeight: 600 }}>{g.propertyName}</Link></td>
                                        <td>{g.monthLabel}</td>
                                        <td><span className="badge badge-neutral">{g.category}</span></td>
                                        <td>{g.description}</td>
                                        <td className="num text-danger" style={{ fontWeight: 700 }}>-{formatBRL(g.amount, { hide: hideValues })}</td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                        {filteredExpenses.length > 0 && (
                            <tfoot>
                                <tr style={{ fontWeight: 800, background: "rgba(255,255,255,0.03)" }}>
                                    <td colSpan={4}>
                                        Total de Despesas ({filteredExpenses.length} {filteredExpenses.length === 1 ? "lançamento" : "lançamentos"})
                                    </td>
                                    <td className="num text-danger">-{formatBRL(expenseTotals, { hide: hideValues })}</td>
                                </tr>
                            </tfoot>
                        )}
                    </table>
                </div>
            )}

            {activeTab === "loans" && (
                <div className="table-container">
                    <table className="data-table">
                        <thead>
                            <tr>
                                <th>Cliente</th>
                                <th>Modalidade</th>
                                <th className="num">Principal</th>
                                <th className="num">Abatido</th>
                                <th className="num">Lucro</th>
                                <th className="num">Recebido</th>
                                <th className="num">Restante</th>
                                <th>Vencimento</th>
                                <th>Status</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredLoans.length === 0 ? (
                                <tr><td colSpan={9} style={{ textAlign: "center", padding: "2rem", color: "var(--text-muted)" }}>Nenhum empréstimo encontrado.</td></tr>
                            ) : (
                                filteredLoans.map((l) => (
                                    <tr key={l.id}>
                                        <td><Link href={`/loans/${l.id}`} style={{ fontWeight: 600 }}>{l.clientName}</Link></td>
                                        <td><span className="badge badge-neutral">{l.modality}</span></td>
                                        <td className="num">{formatBRL(l.principal, { hide: hideValues })}</td>
                                        <td className="num text-accent">{l.amortized > 0 ? formatBRL(l.amortized, { hide: hideValues }) : "—"}</td>
                                        <td className={`num ${l.interest < 0 ? "text-danger" : "text-success"}`}>{formatBRL(l.interest, { hide: hideValues, showSign: true })}</td>
                                        <td className="num text-success">{formatBRL(l.paidAmount, { hide: hideValues })}</td>
                                        <td className="num" style={{ fontWeight: 700 }}>{formatBRL(l.remainingAmount, { hide: hideValues })}</td>
                                        <td className="mono">{l.dueDate}</td>
                                        <td>
                                            <span className={`badge ${l.status === "Recebido" ? "badge-success" : l.status === "Atrasado" ? "badge-danger" : "badge-accent"}`}>
                                                {l.status}
                                            </span>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                        {filteredLoans.length > 0 && (
                            <tfoot>
                                <tr style={{ fontWeight: 800, background: "rgba(255,255,255,0.03)" }}>
                                    <td colSpan={2}>
                                        Totais ({filteredLoans.length} {filteredLoans.length === 1 ? "contrato" : "contratos"})
                                    </td>
                                    <td className="num">{formatBRL(loanTotals.principal, { hide: hideValues })}</td>
                                    <td className="num text-accent">{formatBRL(loanTotals.amortized, { hide: hideValues })}</td>
                                    <td className="num text-success">{formatBRL(loanTotals.profit, { hide: hideValues })}</td>
                                    <td className="num text-success">{formatBRL(loanTotals.paid, { hide: hideValues })}</td>
                                    <td className="num">{formatBRL(loanTotals.remaining, { hide: hideValues })}</td>
                                    <td colSpan={2} />
                                </tr>
                            </tfoot>
                        )}
                    </table>
                </div>
            )}

            {activeTab === "capital" && (
                <div className="table-container">
                    <table className="data-table">
                        <thead>
                            <tr>
                                <th>Instituição</th>
                                <th>Produto</th>
                                <th>Aporte</th>
                                <th className="num">% CDI</th>
                                <th className="num">Principal</th>
                                <th className="num">IOF + IR</th>
                                <th className="num">Saldo Líquido</th>
                                <th className="num">Lucro Líq.</th>
                            </tr>
                        </thead>
                        <tbody>
                            {capitalLoading && filteredCapital.length === 0 ? (
                                <tr><td colSpan={8} style={{ textAlign: "center", padding: "2rem", color: "var(--text-secondary)" }}>Calculando posições CDI...</td></tr>
                            ) : filteredCapital.length === 0 ? (
                                <tr><td colSpan={8} style={{ textAlign: "center", padding: "2rem", color: "var(--text-muted)" }}>Nenhum lote de investimento ativo encontrado.</td></tr>
                            ) : (
                                filteredCapital.map((c) => (
                                    <tr key={c.id}>
                                        <td><Link href="/capital" style={{ fontWeight: 600 }}>{c.bankName}</Link></td>
                                        <td className="text-secondary">{c.productName}</td>
                                        <td className="mono">{c.depositDate}</td>
                                        <td className="num">{c.cdiPct}%</td>
                                        <td className="num">{formatBRL(c.principal, { hide: hideValues })}</td>
                                        <td className="num text-danger">{formatBRL(c.iofAmount + c.irAmount, { hide: hideValues })}</td>
                                        <td className="num" style={{ fontWeight: 700 }}>{formatBRL(c.netBalance, { hide: hideValues })}</td>
                                        <td className="num text-success" style={{ fontWeight: 700 }}>{formatBRL(c.netYield, { hide: hideValues, showSign: true })}</td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                        {filteredCapital.length > 0 && (
                            <tfoot>
                                <tr style={{ fontWeight: 800, background: "rgba(255,255,255,0.03)" }}>
                                    <td colSpan={4}>
                                        Totais ({filteredCapital.length} {filteredCapital.length === 1 ? "lote" : "lotes"})
                                    </td>
                                    <td className="num">{formatBRL(capitalTotals.principal, { hide: hideValues })}</td>
                                    <td className="num text-danger">{formatBRL(capitalTotals.taxes, { hide: hideValues })}</td>
                                    <td className="num">{formatBRL(capitalTotals.net, { hide: hideValues })}</td>
                                    <td className="num text-success">{formatBRL(capitalTotals.yieldNet, { hide: hideValues, showSign: true })}</td>
                                </tr>
                            </tfoot>
                        )}
                    </table>
                </div>
            )}
        </div>
    );
}
