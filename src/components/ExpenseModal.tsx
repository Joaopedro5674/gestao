"use client";

import React, { useEffect, useState } from "react";
import { Receipt } from "lucide-react";
import Modal from "./ui/Modal";
import { formatCurrencyInput, formatNumberToInput, parseCurrencyInput } from "@/utils/formatters";
import { getNowBRT } from "@/utils/dateBrt";
import type { ImovelGasto } from "@/types";

const EXPENSE_CATEGORIES = ["Manutenção", "IPTU", "Condomínio", "Reforma", "Água/Luz", "Outros"];

interface ExpenseModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSave: (payload: {
        descricao: string;
        valor: number;
        categoria: string;
        mesRef: string; // YYYY-MM-01
    }) => Promise<void>;
    defaultMonthYm?: string; // YYYY-MM
    propertyName?: string;
    initialExpense?: ImovelGasto | null;
}

export default function ExpenseModal({
    isOpen,
    onClose,
    onSave,
    defaultMonthYm,
    propertyName,
    initialExpense,
}: ExpenseModalProps) {
    const fallbackYm = defaultMonthYm || getNowBRT().yearMonth;
    const [descricao, setDescricao] = useState("");
    const [valorRaw, setValorRaw] = useState("");
    const [categoria, setCategoria] = useState("Manutenção");
    const [mesYm, setMesYm] = useState(fallbackYm);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const isEdit = Boolean(initialExpense);

    useEffect(() => {
        if (!isOpen) return;
        if (initialExpense) {
            setDescricao(initialExpense.descricao || "");
            setValorRaw(formatNumberToInput(initialExpense.valor));
            const rawCat = initialExpense.categoria || "Manutenção";
            setCategoria(EXPENSE_CATEGORIES.includes(rawCat) ? rawCat : "Manutenção");
            setMesYm(initialExpense.mes_ref ? initialExpense.mes_ref.slice(0, 7) : fallbackYm);
        } else {
            setDescricao("");
            setValorRaw("");
            setCategoria("Manutenção");
            setMesYm(defaultMonthYm || getNowBRT().yearMonth);
        }
        setError(null);
    }, [isOpen, initialExpense, defaultMonthYm, fallbackYm]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);

        const parsedValue = parseCurrencyInput(valorRaw);
        if (!descricao.trim()) {
            setError("Informe a descrição do gasto.");
            return;
        }
        if (parsedValue <= 0) {
            setError("Informe um valor maior que zero.");
            return;
        }
        if (!/^\d{4}-\d{2}$/.test(mesYm.slice(0, 7))) {
            setError("Selecione uma competência válida (mês/ano).");
            return;
        }

        setSubmitting(true);
        try {
            await onSave({
                descricao: descricao.trim(),
                valor: parsedValue,
                categoria,
                mesRef: `${mesYm.slice(0, 7)}-01`,
            });
            onClose();
        } catch {
            setError("Não foi possível salvar o gasto. Tente novamente.");
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={isEdit ? "Editar Gasto do Imóvel" : "Registrar Gasto do Imóvel"}
            subtitle={propertyName ? `Lançamento vinculado a ${propertyName}` : "Despesa descontada do lucro líquido do mês"}
            size="sm"
            disableBackdropClose={submitting}
            footer={
                <>
                    <button type="button" onClick={onClose} className="btn btn-secondary" disabled={submitting}>
                        Cancelar
                    </button>
                    <button type="submit" form="expense-modal-form" className="btn btn-primary" disabled={submitting}>
                        <Receipt size={15} />
                        {submitting ? "Salvando..." : isEdit ? "Atualizar Gasto" : "Salvar Gasto"}
                    </button>
                </>
            }
        >
            <form id="expense-modal-form" onSubmit={handleSubmit}>
                {error && (
                    <div
                        className="card-subtle"
                        style={{
                            marginBottom: "1rem",
                            background: "var(--danger-soft)",
                            borderColor: "var(--danger-border)",
                            color: "var(--danger)",
                            fontSize: "0.84rem",
                        }}
                    >
                        {error}
                    </div>
                )}

                <div className="form-group">
                    <label htmlFor="exp-desc" className="label">
                        Descrição *
                    </label>
                    <input
                        id="exp-desc"
                        type="text"
                        required
                        placeholder="Ex: Reparo hidráulico, pintura, IPTU..."
                        value={descricao}
                        onChange={(e) => setDescricao(e.target.value)}
                        className="input"
                    />
                </div>

                <div className="grid-2" style={{ gap: "0.75rem" }}>
                    <div className="form-group">
                        <label htmlFor="exp-valor" className="label">
                            Valor (R$) *
                        </label>
                        <input
                            id="exp-valor"
                            type="text"
                            inputMode="decimal"
                            required
                            placeholder="0,00"
                            value={valorRaw}
                            onChange={(e) => setValorRaw(formatCurrencyInput(e.target.value))}
                            className="input mono"
                        />
                    </div>

                    <div className="form-group">
                        <label htmlFor="exp-month" className="label">
                            Competência *
                        </label>
                        <input
                            id="exp-month"
                            type="month"
                            required
                            value={mesYm}
                            onChange={(e) => setMesYm(e.target.value)}
                            className="input mono"
                        />
                    </div>
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                    <label htmlFor="exp-cat" className="label">
                        Categoria
                    </label>
                    <select
                        id="exp-cat"
                        value={categoria}
                        onChange={(e) => setCategoria(e.target.value)}
                        className="select"
                    >
                        {EXPENSE_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                                {cat}
                            </option>
                        ))}
                    </select>
                </div>
            </form>
        </Modal>
    );
}
