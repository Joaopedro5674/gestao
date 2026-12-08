"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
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
    const [dataFimContrato, setDataFimContrato] = useState(
        property?.data_fim_contrato ? property.data_fim_contrato.slice(0, 10) : ""
    );
    const [valorMercadoRaw, setValorMercadoRaw] = useState(
        property?.valor_mercado ? formatNumberToInput(property.valor_mercado) : ""
    );
    const [indiceReajuste, setIndiceReajuste] = useState(property?.indice_reajuste || "IPCA");
    const [multaPct, setMultaPct] = useState(
        property?.multa_atraso_pct ? String(property.multa_atraso_pct).replace(".", ",") : ""
    );
    const [moraDiaPct, setMoraDiaPct] = useState(
        property?.juros_mora_dia_pct ? String(property.juros_mora_dia_pct).replace(".", ",") : ""
    );
    const [observacoes, setObservacoes] = useState(property?.observacoes || "");
    const [ativo, setAtivo] = useState(property ? property.ativo : true);

    const [submitting, setSubmitting] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [deleteModalOpen, setDeleteModalOpen] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // CORRIGIDO P1: depende apenas de [mode, property?.id] para que Realtime nunca apague o que o usuário está digitando!
    const propId = property?.id;
    useEffect(() => {
        if (mode === "edit" && property) {
            setNome(property.nome || "");
            setClienteNome(property.cliente_nome || "");
            setTelefone(formatPhoneBR(property.telefone || ""));
            setEndereco(property.endereco || "");
            setValorRaw(formatNumberToInput(property.valor_aluguel));
            setDiaPagamento(String(property.dia_pagamento || 10));
            setDataInicioContrato(property.data_inicio_contrato?.slice(0, 10) || "");
            setDataFimContrato(property.data_fim_contrato?.slice(0, 10) || "");
            setValorMercadoRaw(property.valor_mercado ? formatNumberToInput(property.valor_mercado) : "");
            setIndiceReajuste(property.indice_reajuste || "IPCA");
            setMultaPct(property.multa_atraso_pct ? String(property.multa_atraso_pct).replace(".", ",") : "");
            setMoraDiaPct(property.juros_mora_dia_pct ? String(property.juros_mora_dia_pct).replace(".", ",") : "");
            setObservacoes(property.observacoes || "");
            setAtivo(property.ativo);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mode, propId]);

    const backHref = mode === "edit" && property ? `/properties/${property.id}` : "/properties";

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);

        const parsedRent = parseCurrencyInput(valorRaw);
        const parsedDay = Math.floor(Number(diaPagamento));
        const phoneDigits = telefone.replace(/\D/g, "");
        const parsedMarket = valorMercadoRaw ? parseCurrencyInput(valorMercadoRaw) : null;
        const parsedMulta = multaPct ? Number(multaPct.replace(",", ".")) : 0;
        const parsedMora = moraDiaPct ? Number(moraDiaPct.replace(",", ".")) : 0;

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
        if (phoneDigits.length > 0 && phoneDigits.length < 10) {
            setError("Telefone incompleto. Informe DDD + número (10 ou 11 dígitos) ou deixe em branco.");
            return;
        }
        if (dataInicioContrato && dataFimContrato && dataFimContrato < dataInicioContrato) {
            setError("A data de término do contrato deve ser posterior ao início.");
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
                data_fim_contrato: dataFimContrato || null,
                valor_mercado: parsedMarket && parsedMarket > 0 ? parsedMarket : null,
                indice_reajuste: indiceReajuste || "IPCA",
                multa_atraso_pct: Number.isFinite(parsedMulta) && parsedMulta >= 0 ? parsedMulta : 0,
                juros_mora_dia_pct: Number.isFinite(parsedMora) && parsedMora >= 0 ? parsedMora : 0,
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
            const idToDelete = property.id;
            router.replace("/properties");
            await deletarImovel(idToDelete);
        } catch {
            setDeleting(false);
        }
    };

    return (
        <div className="page-shell page-shell-narrow">
            <header className="page-header">
                <div>
                    <Link
                        href={backHref}
                        className="btn btn-ghost btn-sm"
                        style={{ paddingLeft: 0, marginBottom: "0.35rem" }}
                    >
                        <ArrowLeft size={15} /> Voltar
                    </Link>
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
                        Condições do Aluguel & Contrato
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
                                type="text"
                                inputMode="numeric"
                                maxLength={2}
                                required
                                value={diaPagamento}
                                onChange={(e) => setDiaPagamento(e.target.value.replace(/\D/g, "").slice(0, 2))}
                                className="input mono"
                            />
                        </div>

                        <div className="form-group">
                            <label htmlFor="prop-mercado" className="label">Valor de Mercado (p/ Cap Rate)</label>
                            <input
                                id="prop-mercado"
                                type="text"
                                inputMode="decimal"
                                placeholder="Ex: 350.000,00"
                                value={valorMercadoRaw}
                                onChange={(e) => setValorMercadoRaw(formatCurrencyInput(e.target.value))}
                                className="input mono"
                            />
                        </div>
                    </div>

                    <div className="grid-3">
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

                        <div className="form-group">
                            <label htmlFor="prop-fim" className="label">Término / Renovação</label>
                            <input
                                id="prop-fim"
                                type="date"
                                value={dataFimContrato}
                                onChange={(e) => setDataFimContrato(e.target.value)}
                                className="input mono"
                            />
                        </div>

                        <div className="form-group">
                            <label htmlFor="prop-indice" className="label">Índice de Reajuste</label>
                            <select
                                id="prop-indice"
                                value={indiceReajuste}
                                onChange={(e) => setIndiceReajuste(e.target.value)}
                                className="select"
                            >
                                <option value="IPCA">IPCA (Anual)</option>
                                <option value="IGPM">IGP-M (Anual)</option>
                                <option value="FIXO">Fixo / Combinado</option>
                            </select>
                        </div>
                    </div>

                    <div className="grid-2">
                        <div className="form-group">
                            <label htmlFor="prop-multa" className="label">Multa por Atraso (% opcional)</label>
                            <input
                                id="prop-multa"
                                type="text"
                                inputMode="decimal"
                                placeholder="Ex: 2 ou 10"
                                value={multaPct}
                                onChange={(e) => setMultaPct(e.target.value.replace(/[^\d.,]/g, ""))}
                                className="input mono"
                            />
                        </div>

                        <div className="form-group">
                            <label htmlFor="prop-mora" className="label">Juros de Mora (% ao dia, opcional)</label>
                            <input
                                id="prop-mora"
                                type="text"
                                inputMode="decimal"
                                placeholder="Ex: 0,033"
                                value={moraDiaPct}
                                onChange={(e) => setMoraDiaPct(e.target.value.replace(/[^\d.,]/g, ""))}
                                className="input mono"
                            />
                        </div>
                    </div>

                    <div className="form-group" style={{ marginBottom: 0 }}>
                        <label htmlFor="prop-obs" className="label">Observações / Caução</label>
                        <textarea
                            id="prop-obs"
                            placeholder="Ex: Caução de 2 meses, reajuste anual pelo IPCA..."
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
                                Desativar pausa novas cobranças mensais, limpa pendências zeradas do mês atual e preserva o histórico.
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
                    <Link href={backHref} className="btn btn-secondary">
                        Cancelar
                    </Link>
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
