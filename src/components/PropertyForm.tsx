"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Save, Trash2, Building2 } from "lucide-react";
import { useApp } from "@/context/AppContext";
import DeleteConfirmModal from "./DeleteConfirmModal";
import type { Imovel } from "@/types";
import {
    formatCurrencyInput,
    formatNumberToInput,
    formatPhoneBR,
    parseCurrencyInput,
} from "@/utils/formatters";

interface PropertyFormProps {
    mode: "create" | "edit";
    property?: Imovel;
}

export default function PropertyForm({ mode, property }: PropertyFormProps) {
    const router = useRouter();
    const { adicionarImovel, atualizarImovel, deletarImovel } = useApp();

    const [nome, setNome] = useState(property?.nome || "");
    const [clienteNome, setClienteNome] = useState(property?.cliente_nome || "");
    const [telefone, setTelefone] = useState(formatPhoneBR(property?.telefone || ""));
    const [endereco, setEndereco] = useState(property?.endereco || "");
    const [valorRaw, setValorRaw] = useState(
        property?.valor_aluguel ? formatNumberToInput(property.valor_aluguel) : ""
    );
    const [diaPagamento, setDiaPagamento] = useState(
        property?.dia_pagamento ? String(property.dia_pagamento) : "10"
    );
    const [dataInicioContrato, setDataInicioContrato] = useState(
        property?.data_inicio_contrato ? property.data_inicio_contrato.slice(0, 10) : ""
    );
    const [observacoes, setObservacoes] = useState(property?.observacoes || "");
    const [ativo, setAtivo] = useState(property ? property.ativo : true);

    const [submitting, setSubmitting] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [deleteModalOpen, setDeleteModalOpen] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (mode === "edit" && property) {
            setNome(property.nome || "");
            setClienteNome(property.cliente_nome || "");
            setTelefone(formatPhoneBR(property.telefone || ""));
            setEndereco(property.endereco || "");
            setValorRaw(formatNumberToInput(property.valor_aluguel));
            setDiaPagamento(String(property.dia_pagamento || 10));
            setDataInicioContrato(property.data_inicio_contrato?.slice(0, 10) || "");
            setObservacoes(property.observacoes || "");
            setAtivo(property.ativo);
        }
    }, [mode, property]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);

        const parsedRent = parseCurrencyInput(valorRaw);
        const parsedDay = Math.floor(Number(diaPagamento));

        if (!nome.trim()) {
            setError("Informe o nome ou identificação do imóvel.");
            return;
        }
        if (parsedRent <= 0) {
            setError("O valor do aluguel deve ser maior que zero.");
            return;
        }
        if (!Number.isFinite(parsedDay) || parsedDay < 1 || parsedDay > 31) {
            setError("Informe um dia de vencimento entre 1 e 31.");
            return;
        }

        setSubmitting(true);
        try {
            const payload = {
                nome: nome.trim(),
                cliente_nome: clienteNome.trim() || null,
                telefone: telefone.trim() || null,
                endereco: endereco.trim() || null,
                valor_aluguel: parsedRent,
                dia_pagamento: parsedDay,
                data_inicio_contrato: dataInicioContrato || null,
                observacoes: observacoes.trim() || null,
                ativo,
            };

            if (mode === "create") {
                await adicionarImovel(payload);
                router.push("/properties");
            } else if (property) {
                await atualizarImovel(property.id, payload);
                router.push(`/properties/${property.id}`);
            }
        } catch {
            setError("Não foi possível salvar o imóvel. Verifique os dados e tente novamente.");
        } finally {
            setSubmitting(false);
        }
    };

    const handleDelete = async () => {
        if (!property) return;
        setDeleting(true);
        try {
            await deletarImovel(property.id);
            router.replace("/properties");
        } catch {
            setDeleting(false);
        }
    };

    return (
        <div className="page-shell page-shell-narrow">
            <header className="page-header">
                <div>
                    <button
                        type="button"
                        onClick={() => router.back()}
                        className="btn btn-ghost btn-sm"
                        style={{ paddingLeft: 0, marginBottom: "0.35rem" }}
                    >
                        <ArrowLeft size={15} /> Voltar
                    </button>
                    <div className="page-eyebrow">
                        <Building2 size={13} />
                        <span>{mode === "create" ? "Novo Ativo Imobiliário" : "Editar Contrato"}</span>
                    </div>
                    <h1>{mode === "create" ? "Cadastrar Imóvel" : property?.nome || "Editar Imóvel"}</h1>
                </div>

                {mode === "edit" && property && (
                    <button
                        type="button"
                        onClick={() => setDeleteModalOpen(true)}
                        className="btn btn-danger-outline btn-sm"
                    >
                        <Trash2 size={15} />
                        Excluir Imóvel
                    </button>
                )}
            </header>

            <form onSubmit={handleSubmit} className="card" style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
                {error && (
                    <div
                        role="alert"
                        className="card-subtle"
                        style={{
                            background: "var(--danger-soft)",
                            borderColor: "var(--danger-border)",
                            color: "var(--danger)",
                            fontSize: "0.86rem",
                        }}
                    >
                        {error}
                    </div>
                )}

                <div>
                    <h3 style={{ marginBottom: "0.85rem", fontSize: "0.95rem", color: "var(--text-secondary)" }}>
                        Identificação & Locatário
                    </h3>
                    <div className="grid-2">
                        <div className="form-group">
                            <label htmlFor="prop-nome" className="label">Nome / Identificação *</label>
                            <input
                                id="prop-nome"
                                type="text"
                                required
                                placeholder="Ex: Casa Centro, Apto 302..."
                                value={nome}
                                onChange={(e) => setNome(e.target.value)}
                                className="input"
                            />
                        </div>

                        <div className="form-group">
                            <label htmlFor="prop-cliente" className="label">Nome do Inquilino</label>
                            <input
                                id="prop-cliente"
                                type="text"
                                placeholder="Nome completo"
                                value={clienteNome}
                                onChange={(e) => setClienteNome(e.target.value)}
                                className="input"
                            />
                        </div>

                        <div className="form-group">
                            <label htmlFor="prop-tel" className="label">Telefone / WhatsApp</label>
                            <input
                                id="prop-tel"
                                type="tel"
                                placeholder="(11) 99999-9999"
                                value={telefone}
                                onChange={(e) => setTelefone(formatPhoneBR(e.target.value))}
                                className="input mono"
                            />
                        </div>

                        <div className="form-group">
                            <label htmlFor="prop-end" className="label">Endereço</label>
                            <input
                                id="prop-end"
                                type="text"
                                placeholder="Rua, número, bairro"
                                value={endereco}
                                onChange={(e) => setEndereco(e.target.value)}
                                className="input"
                            />
                        </div>
                    </div>
                </div>

                <div className="divider" style={{ margin: 0 }} />

                <div>
                    <h3 style={{ marginBottom: "0.85rem", fontSize: "0.95rem", color: "var(--text-secondary)" }}>
                        Condições do Aluguel
                    </h3>
                    <div className="grid-3">
                        <div className="form-group">
                            <label htmlFor="prop-valor" className="label">Valor do Aluguel (R$) *</label>
                            <input
                                id="prop-valor"
                                type="text"
                                inputMode="decimal"
                                required
                                placeholder="1.500,00"
                                value={valorRaw}
                                onChange={(e) => setValorRaw(formatCurrencyInput(e.target.value))}
                                className="input mono"
                            />
                        </div>

                        <div className="form-group">
                            <label htmlFor="prop-dia" className="label">Dia de Vencimento (1–31) *</label>
                            <input
                                id="prop-dia"
                                type="number"
                                min={1}
                                max={31}
                                required
                                value={diaPagamento}
                                onChange={(e) => setDiaPagamento(e.target.value)}
                                className="input mono"
                            />
                        </div>

                        <div className="form-group">
                            <label htmlFor="prop-inicio" className="label">Início do Contrato</label>
                            <input
                                id="prop-inicio"
                                type="date"
                                value={dataInicioContrato}
                                onChange={(e) => setDataInicioContrato(e.target.value)}
                                className="input mono"
                            />
                        </div>
                    </div>

                    <div className="form-group" style={{ marginBottom: 0 }}>
                        <label htmlFor="prop-obs" className="label">Observações / Reajuste</label>
                        <textarea
                            id="prop-obs"
                            placeholder="Ex: Caução de 2 meses, reajuste anual pelo IGP-M..."
                            value={observacoes}
                            onChange={(e) => setObservacoes(e.target.value)}
                            className="textarea"
                        />
                    </div>
                </div>

                {mode === "edit" && (
                    <div
                        className="card-subtle"
                        style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: "1rem",
                        }}
                    >
                        <div>
                            <div style={{ fontWeight: 600, fontSize: "0.9rem" }}>Contrato Ativo</div>
                            <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                                Imóveis inativos pausam novas cobranças mensais mas preservam todo o histórico.
                            </div>
                        </div>
                        <button
                            type="button"
                            role="switch"
                            aria-checked={ativo}
                            onClick={() => setAtivo((prev) => !prev)}
                            className={`switch ${ativo ? "switch-checked" : ""}`}
                        >
                            <span className="switch-thumb" />
                        </button>
                    </div>
                )}

                <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.65rem", paddingTop: "0.5rem" }}>
                    <button type="button" onClick={() => router.back()} className="btn btn-secondary" disabled={submitting}>
                        Cancelar
                    </button>
                    <button type="submit" className="btn btn-primary" disabled={submitting}>
                        <Save size={16} />
                        {submitting ? "Salvando..." : mode === "create" ? "Cadastrar Imóvel" : "Salvar Alterações"}
                    </button>
                </div>
            </form>

            {mode === "edit" && property && (
                <DeleteConfirmModal
                    isOpen={deleteModalOpen}
                    onClose={() => setDeleteModalOpen(false)}
                    onConfirm={handleDelete}
                    itemName={property.nome}
                    description={`Deseja excluir "${property.nome}"? Todos os pagamentos e gastos vinculados a este imóvel serão removidos permanentemente.`}
                    isDeleting={deleting}
                />
            )}
        </div>
    );
}
