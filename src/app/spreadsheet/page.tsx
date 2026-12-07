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
    FileSpreadsheet,
} from "lucide-react";
import { useApp } from "@/context/AppContext";
import { useFinancialData } from "@/hooks/useFinancialData";
import { useToast } from "@/components/ToastProvider";
import { exportToCSV, exportToExcel } from "@/utils/exportUtils";
import { formatMonthYearBR, getNowBRT } from "@/utils/dateBrt";
import { formatBRL, roundMoney } from "@/utils/formatters";

type SheetTab = "rentals" | "loans" | "capital";

export default function SpreadsheetPage() {
    const { hideValues } = useApp();
    const { loading, spreadsheet } = useFinancialData();
    const { showToast } = useToast();

    const nowBrt = getNowBRT();
    const [activeTab, setActiveTab] = useState<SheetTab>("rentals");
    const [search, setSearch] = useState("");
    const [selectedMonth, setSelectedMonth] = useState<string>("ALL");
    const [statusFilter, setStatusFilter] = useState<string>("ALL");
    const [onlyActiveLoans, setOnlyActiveLoans] = useState(false);

    const filteredRentals = useMemo(() => {
        const q = search.trim().toLowerCase();
        return spreadsheet.rentals.filter((r) => {
            if (selectedMonth !== "ALL" && r.monthRef !== selectedMonth) return false;
            if (statusFilter !== "ALL" && r.status !== statusFilter) return false;
            if (q && !r.propertyName.toLowerCase().includes(q) && !r.tenantName.toLowerCase().includes(q)) {
                return false;
            }
            return true;
        });
    }, [spreadsheet.rentals, selectedMonth, statusFilter, search]);

    const filteredLoans = useMemo(() => {
        const q = search.trim().toLowerCase();
        return spreadsheet.loans.filter((l) => {
            if (onlyActiveLoans && l.status === "Recebido") return false;
            if (statusFilter !== "ALL" && l.status !== statusFilter) return false;
            if (q && !l.clientName.toLowerCase().includes(q) && !l.modality.toLowerCase().includes(q)) {
                return false;
            }
            return true;
        });
    }, [spreadsheet.loans, onlyActiveLoans, statusFilter, search]);

    const filteredCapital = useMemo(() => {
        const q = search.trim().toLowerCase();
        return spreadsheet.capital.filter((c) => {
            if (q && !c.bankName.toLowerCase().includes(q) && !c.productName.toLowerCase().includes(q)) {
                return false;
            }
            return true;
        });
    }, [spreadsheet.capital, search]);

    const handleTabChange = (tab: SheetTab) => {
        setActiveTab(tab);
        setStatusFilter("ALL");
    };

    const rentalTotals = useMemo(() => {
        return {
            gross: roundMoney(filteredRentals.reduce((a, r) => a + (r.status === "Pago" ? r.rentValue : 0), 0)),
            expenses: roundMoney(filteredRentals.reduce((a, r) => a + r.expenses, 0)),
            net: roundMoney(filteredRentals.reduce((a, r) => a + r.netProfit, 0)),
        };
    }, [filteredRentals]);

    const loanTotals = useMemo(() => {
        return {
            principal: roundMoney(filteredLoans.reduce((a, l) => a + l.principal, 0)),
            profit: roundMoney(filteredLoans.reduce((a, l) => a + l.interest, 0)),
            paid: roundMoney(filteredLoans.reduce((a, l) => a + l.paidAmount, 0)),
            remaining: roundMoney(filteredLoans.reduce((a, l) => a + l.remainingAmount, 0)),
        };
    }, [filteredLoans]);

    const capitalTotals = useMemo(() => {
        return {
            principal: roundMoney(filteredCapital.reduce((a, c) => a + c.principal, 0)),
            gross: roundMoney(filteredCapital.reduce((a, c) => a + c.grossBalance, 0)),
            taxes: roundMoney(filteredCapital.reduce((a, c) => a + c.iofAmount + c.irAmount, 0)),
            net: roundMoney(filteredCapital.reduce((a, c) => a + c.netBalance, 0)),
        };
    }, [filteredCapital]);

    const handleExportExcel = () => {
        exportToExcel(
            [
                {
                    name: "Aluguéis",
                    data: filteredRentals.map((r) => ({
                        Imóvel: r.propertyName,
                        Inquilino: r.tenantName,
                        Competência: r.monthLabel,
                        Aluguel: r.rentValue,
                        Gastos: r.expenses,
                        "Lucro Líquido": r.netProfit,
                        Status: r.status,
                        "Recebido Em": r.paidDate || "—",
                    })),
                },
                {
                    name: "Empréstimos",
                    data: filteredLoans.map((l) => ({
                        Cliente: l.clientName,
                        Modalidade: l.modality,
                        Principal: l.principal,
                        "Taxa %": l.rate,
                        Lucro: l.interest,
                        "Total Contrato": l.total,
                        "Já Recebido": l.paidAmount,
                        "Saldo Restante": l.remainingAmount,
                        Início: l.startDate,
                        Vencimento: l.dueDate,
                        Status: l.status,
                        "Recebido Em": l.paidDate || "—",
                    })),
                },
                {
                    name: "Capital",
                    data: filteredCapital.map((c) => ({
                        Instituição: c.bankName,
                        Produto: c.productName,
                        Aporte: c.depositDate,
                        "% CDI": c.cdiPct,
                        Principal: c.principal,
                        "Saldo Bruto": c.grossBalance,
                        IOF: c.iofAmount,
                        IR: c.irAmount,
                        "Saldo Líquido": c.netBalance,
                        "Lucro Líquido": c.netYield,
                    })),
                },
            ],
            `planilha-patrimonial-${nowBrt.dateStr}.xlsx`
        );
        showToast("Planilha Excel (.xlsx) gerada com os filtros atuais!", "success");
    };

    const handleExportCurrentCsv = () => {
        if (activeTab === "rentals") {
            exportToCSV(
                filteredRentals.map((r) => ({
                    Imóvel: r.propertyName,
                    Inquilino: r.tenantName,
                    Competência: r.monthLabel,
                    Aluguel: r.rentValue,
                    Gastos: r.expenses,
                    "Lucro Líquido": r.netProfit,
                    Status: r.status,
                    "Recebido Em": r.paidDate || "",
                })),
                `alugueis-${nowBrt.dateStr}.csv`
            );
        } else if (activeTab === "loans") {
            exportToCSV(
                filteredLoans.map((l) => ({
                    Cliente: l.clientName,
                    Modalidade: l.modality,
                    Principal: l.principal,
                    "Taxa %": l.rate,
                    Lucro: l.interest,
                    "Já Recebido": l.paidAmount,
                    "Saldo Restante": l.remainingAmount,
                    Vencimento: l.dueDate,
                    Status: l.status,
                    "Recebido Em": l.paidDate || "",
                })),
                `emprestimos-${nowBrt.dateStr}.csv`
            );
        } else {
            exportToCSV(
                filteredCapital.map((c) => ({
                    Instituição: c.bankName,
                    Produto: c.productName,
                    Aporte: c.depositDate,
                    "% CDI": c.cdiPct,
                    Principal: c.principal,
                    "Saldo Líquido": c.netBalance,
                    "Lucro Líquido": c.netYield,
                })),
                `capital-${nowBrt.dateStr}.csv`
            );
        }
        showToast("Arquivo CSV exportado!", "success");
    };

    if (loading) {
        return (
            <div className="page-shell">
                <div className="skeleton" style={{ height: 48, width: 260, marginBottom: 20 }} />
                <div className="skeleton" style={{ height: 320 }} />
            </div>
        );
    }

    return (
        <div className="page-shell">
            <header className="page-header">
                <div>
                    <Link
                        href="/"
                        style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.35rem",
                            fontSize: "0.8rem",
                            color: "var(--text-secondary)",
                            marginBottom: "0.4rem",
                        }}
                    >
                        <ArrowLeft size={14} /> Voltar ao Dashboard
                    </Link>
                    <div className="page-eyebrow">
                        <FileSpreadsheet size={13} />
                        <span>Consolidação Contábil</span>
                    </div>
                    <h1>Planilha Geral</h1>
                </div>

                <div className="header-actions">
                    <button type="button" onClick={handleExportCurrentCsv} className="btn btn-secondary">
                        <Download size={16} />
                        CSV da Aba
                    </button>
                    <button type="button" onClick={handleExportExcel} className="btn btn-success">
                        <Download size={16} />
                        Excel Completo (.xlsx)
                    </button>
                </div>
            </header>

            {/* Abas + Filtros */}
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
                    <button
                        type="button"
                        onClick={() => handleTabChange("rentals")}
                        className={`tab-btn ${activeTab === "rentals" ? "tab-btn-active" : ""}`}
                    >
                        <Building2 size={15} />
                        Aluguéis ({filteredRentals.length})
                    </button>
                    <button
                        type="button"
                        onClick={() => handleTabChange("loans")}
                        className={`tab-btn ${activeTab === "loans" ? "tab-btn-active" : ""}`}
                    >
                        <Banknote size={15} />
                        Empréstimos ({filteredLoans.length})
                    </button>
                    <button
                        type="button"
                        onClick={() => handleTabChange("capital")}
                        className={`tab-btn ${activeTab === "capital" ? "tab-btn-active" : ""}`}
                    >
                        <Landmark size={15} />
                        Capital ({filteredCapital.length})
                    </button>
                </div>

                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.6rem", alignItems: "center", flex: 1, justifyContent: "flex-end" }}>
                    <div className="search-wrap" style={{ maxWidth: 260 }}>
                        <Search size={15} className="search-icon" />
                        <input
                            type="text"
                            placeholder="Buscar registro..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            className="search-input"
                        />
                    </div>

                    {activeTab === "rentals" && (
                        <>
                            <select
                                value={selectedMonth}
                                onChange={(e) => setSelectedMonth(e.target.value)}
                                className="select"
                                style={{ width: "auto", padding: "0.55rem 0.8rem", fontSize: "0.84rem" }}
                                aria-label="Filtrar competência"
                            >
                                <option value="ALL">Todos os meses</option>
                                {spreadsheet.availableMonths.map((ym) => (
                                    <option key={ym} value={ym}>
                                        {formatMonthYearBR(ym)}
                                    </option>
                                ))}
                            </select>
                            <select
                                value={statusFilter}
                                onChange={(e) => setStatusFilter(e.target.value)}
                                className="select"
                                style={{ width: "auto", padding: "0.55rem 0.8rem", fontSize: "0.84rem" }}
                                aria-label="Filtrar status"
                            >
                                <option value="ALL">Todos status</option>
                                <option value="Pago">Pago</option>
                                <option value="Pendente">Pendente</option>
                                <option value="Atrasado">Atrasado</option>
                            </select>
                        </>
                    )}

                    {activeTab === "loans" && (
                        <>
                            <select
                                value={statusFilter}
                                onChange={(e) => setStatusFilter(e.target.value)}
                                className="select"
                                style={{ width: "auto", padding: "0.55rem 0.8rem", fontSize: "0.84rem" }}
                                aria-label="Filtrar status"
                            >
                                <option value="ALL">Todos status</option>
                                <option value="Ativo">Ativo</option>
                                <option value="Atrasado">Atrasado</option>
                                <option value="Recebido">Recebido</option>
                            </select>
                            <label
                                style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "0.45rem",
                                    fontSize: "0.82rem",
                                    color: "var(--text-secondary)",
                                    cursor: "pointer",
                                }}
                            >
                                <input
                                    type="checkbox"
                                    checked={onlyActiveLoans}
                                    onChange={(e) => setOnlyActiveLoans(e.target.checked)}
                                />
                                Ocultar quitados
                            </label>
                        </>
                    )}
                </div>
            </div>

            {/* KPIs Contábeis da Aba */}
            {activeTab === "rentals" && (
                <div className="grid-3" style={{ marginBottom: "1.25rem" }}>
                    <div className="kpi-card">
                        <span className="kpi-label">Receita Recebida</span>
                        <span className="kpi-value text-success">{formatBRL(rentalTotals.gross, { hide: hideValues })}</span>
                    </div>
                    <div className="kpi-card">
                        <span className="kpi-label">Gastos no Filtro</span>
                        <span className="kpi-value text-danger">{formatBRL(rentalTotals.expenses, { hide: hideValues })}</span>
                    </div>
                    <div className="kpi-card">
                        <span className="kpi-label">Lucro Líquido</span>
                        <span className={`kpi-value ${rentalTotals.net < 0 ? "text-danger" : "text-primary"}`}>
                            {formatBRL(rentalTotals.net, { hide: hideValues })}
                        </span>
                    </div>
                </div>
            )}

            {activeTab === "loans" && (
                <div className="grid-kpi" style={{ marginBottom: "1.25rem" }}>
                    <div className="kpi-card">
                        <span className="kpi-label">Principal Emprestado</span>
                        <span className="kpi-value">{formatBRL(loanTotals.principal, { hide: hideValues })}</span>
                    </div>
                    <div className="kpi-card">
                        <span className="kpi-label">Lucro Contratado</span>
                        <span className="kpi-value text-success">{formatBRL(loanTotals.profit, { hide: hideValues })}</span>
                    </div>
                    <div className="kpi-card">
                        <span className="kpi-label">Já Recebido</span>
                        <span className="kpi-value text-info">{formatBRL(loanTotals.paid, { hide: hideValues })}</span>
                    </div>
                    <div className="kpi-card">
                        <span className="kpi-label">Saldo Restante</span>
                        <span className="kpi-value text-warning">{formatBRL(loanTotals.remaining, { hide: hideValues })}</span>
                    </div>
                </div>
            )}

            {activeTab === "capital" && (
                <div className="grid-kpi" style={{ marginBottom: "1.25rem" }}>
                    <div className="kpi-card">
                        <span className="kpi-label">Principal Aplicado</span>
                        <span className="kpi-value">{formatBRL(capitalTotals.principal, { hide: hideValues })}</span>
                    </div>
                    <div className="kpi-card">
                        <span className="kpi-label">Saldo Bruto</span>
                        <span className="kpi-value">{formatBRL(capitalTotals.gross, { hide: hideValues })}</span>
                    </div>
                    <div className="kpi-card">
                        <span className="kpi-label">IOF + IR Provisório</span>
                        <span className="kpi-value text-warning">{formatBRL(capitalTotals.taxes, { hide: hideValues })}</span>
                    </div>
                    <div className="kpi-card">
                        <span className="kpi-label">Saldo Líquido</span>
                        <span className="kpi-value text-success">{formatBRL(capitalTotals.net, { hide: hideValues })}</span>
                    </div>
                </div>
            )}

            {/* Tabela de Dados */}
            <div className="table-container">
                {activeTab === "rentals" && (
                    <table className="data-table">
                        <thead>
                            <tr>
                                <th>Imóvel</th>
                                <th>Inquilino</th>
                                <th>Competência</th>
                                <th>Aluguel</th>
                                <th>Gastos</th>
                                <th>Lucro Líquido</th>
                                <th>Status</th>
                                <th>Recebido Em</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredRentals.length === 0 ? (
                                <tr>
                                    <td colSpan={8} style={{ textAlign: "center", padding: "2rem", color: "var(--text-muted)" }}>
                                        Nenhum registro encontrado para este filtro.
                                    </td>
                                </tr>
                            ) : (
                                filteredRentals.map((r) => (
                                    <tr key={r.id}>
                                        <td>
                                            <Link href={`/properties/${r.propertyId}`} style={{ fontWeight: 600, color: "var(--accent-hover)" }}>
                                                {r.propertyName}
                                            </Link>
                                        </td>
                                        <td className="text-secondary">{r.tenantName}</td>
                                        <td>{r.monthLabel}</td>
                                        <td className="mono">{formatBRL(r.rentValue, { hide: hideValues })}</td>
                                        <td className="mono text-danger">{formatBRL(r.expenses, { hide: hideValues })}</td>
                                        <td className={`mono ${r.netProfit < 0 ? "text-danger" : "text-success"}`} style={{ fontWeight: 700 }}>
                                            {formatBRL(r.netProfit, { hide: hideValues })}
                                        </td>
                                        <td>
                                            <span
                                                className={`badge ${
                                                    r.status === "Pago"
                                                        ? "badge-success"
                                                        : r.status === "Atrasado"
                                                            ? "badge-danger"
                                                            : "badge-warning"
                                                }`}
                                            >
                                                {r.status}
                                            </span>
                                        </td>
                                        <td className="mono text-secondary">{r.paidDate || "—"}</td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                )}

                {activeTab === "loans" && (
                    <table className="data-table">
                        <thead>
                            <tr>
                                <th>Cliente</th>
                                <th>Modalidade</th>
                                <th>Principal</th>
                                <th>Lucro</th>
                                <th>Já Recebido</th>
                                <th>Restante</th>
                                <th>Vencimento</th>
                                <th>Status</th>
                                <th>Recebido Em</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredLoans.length === 0 ? (
                                <tr>
                                    <td colSpan={9} style={{ textAlign: "center", padding: "2rem", color: "var(--text-muted)" }}>
                                        Nenhum empréstimo encontrado para este filtro.
                                    </td>
                                </tr>
                            ) : (
                                filteredLoans.map((l) => (
                                    <tr key={l.id}>
                                        <td>
                                            <Link href={`/loans/${l.id}`} style={{ fontWeight: 600, color: "var(--accent-hover)" }}>
                                                {l.clientName}
                                            </Link>
                                        </td>
                                        <td>
                                            <span className="badge badge-neutral">{l.modality}</span>
                                        </td>
                                        <td className="mono">{formatBRL(l.principal, { hide: hideValues })}</td>
                                        <td className={`mono ${l.interest < 0 ? "text-danger" : "text-success"}`} style={{ fontWeight: 700 }}>
                                            {formatBRL(l.interest, { hide: hideValues })}
                                        </td>
                                        <td className="mono text-info">{formatBRL(l.paidAmount, { hide: hideValues })}</td>
                                        <td className="mono">{formatBRL(l.remainingAmount, { hide: hideValues })}</td>
                                        <td className="mono text-secondary">{l.dueDate}</td>
                                        <td>
                                            <span
                                                className={`badge ${
                                                    l.status === "Recebido"
                                                        ? "badge-success"
                                                        : l.status === "Atrasado"
                                                            ? "badge-danger"
                                                            : "badge-accent"
                                                }`}
                                            >
                                                {l.status}
                                            </span>
                                        </td>
                                        <td className="mono text-secondary">{l.paidDate || "—"}</td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                )}

                {activeTab === "capital" && (
                    <table className="data-table">
                        <thead>
                            <tr>
                                <th>Instituição</th>
                                <th>Produto</th>
                                <th>Data Aporte</th>
                                <th>% CDI</th>
                                <th>Principal</th>
                                <th>Impostos</th>
                                <th>Saldo Líquido</th>
                                <th>Lucro Líquido</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredCapital.length === 0 ? (
                                <tr>
                                    <td colSpan={8} style={{ textAlign: "center", padding: "2rem", color: "var(--text-muted)" }}>
                                        Nenhum lote de investimento ativo encontrado.
                                    </td>
                                </tr>
                            ) : (
                                filteredCapital.map((c) => (
                                    <tr key={c.id}>
                                        <td style={{ fontWeight: 600 }}>{c.bankName}</td>
                                        <td className="text-secondary">{c.productName}</td>
                                        <td className="mono text-secondary">{c.depositDate}</td>
                                        <td className="mono">{c.cdiPct}%</td>
                                        <td className="mono">{formatBRL(c.principal, { hide: hideValues })}</td>
                                        <td className="mono text-warning">{formatBRL(c.iofAmount + c.irAmount, { hide: hideValues })}</td>
                                        <td className="mono" style={{ fontWeight: 700 }}>{formatBRL(c.netBalance, { hide: hideValues })}</td>
                                        <td className="mono text-success" style={{ fontWeight: 700 }}>
                                            {formatBRL(c.netYield, { hide: hideValues, showSign: true })}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                )}
            </div>
        </div>
    );
}
