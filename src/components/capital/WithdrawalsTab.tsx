"use client";

import React from "react";
import { ArrowDownLeft } from "lucide-react";
import { formatBRL } from "@/utils/formatters";
import { formatDateBR } from "@/utils/dateBrt";
import type { CapitalWithdrawalHistoryItem } from "./types";

interface WithdrawalsTabProps {
    withdrawals: CapitalWithdrawalHistoryItem[];
    hideValues: boolean;
}

export default function WithdrawalsTab({ withdrawals, hideValues }: WithdrawalsTabProps) {
    if (withdrawals.length === 0) {
        return (
            <div className="empty-state">
                <div className="empty-state-icon">
                    <ArrowDownLeft size={22} />
                </div>
                <div style={{ fontWeight: 600 }}>Nenhum resgate registrado</div>
                <p style={{ fontSize: "0.84rem" }}>
                    Quando você efetuar resgates FIFO, o detalhamento de principal, lucro, IOF e IR aparecerá aqui.
                </p>
            </div>
        );
    }

    return (
        <div className="table-container">
            <table className="data-table">
                <thead>
                    <tr>
                        <th>Data Resgate</th>
                        <th>Instituição / Produto</th>
                        <th>Principal Retirado</th>
                        <th>Lucro Bruto</th>
                        <th>IOF</th>
                        <th>IR</th>
                        <th>Líquido Recebido</th>
                    </tr>
                </thead>
                <tbody>
                    {withdrawals.map((w) => (
                        <tr key={w.id}>
                            <td className="mono text-secondary">{formatDateBR(w.withdrawal_date)}</td>
                            <td>
                                <div style={{ fontWeight: 600 }}>{w.bank_name}</div>
                                <div style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>
                                    {w.product_name}
                                    {w.deposit_date ? ` · Lote ${formatDateBR(w.deposit_date)}` : ""}
                                </div>
                            </td>
                            <td className="mono">{formatBRL(Number(w.principal_withdrawn), { hide: hideValues })}</td>
                            <td className="mono text-info">{formatBRL(Number(w.gross_yield_realized), { hide: hideValues })}</td>
                            <td className="mono text-warning">{formatBRL(Number(w.iof_paid), { hide: hideValues })}</td>
                            <td className="mono text-warning">{formatBRL(Number(w.ir_paid), { hide: hideValues })}</td>
                            <td className="mono text-success" style={{ fontWeight: 800 }}>
                                {formatBRL(Number(w.net_received), { hide: hideValues })}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
