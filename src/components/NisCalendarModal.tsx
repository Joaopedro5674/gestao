"use client";

import React, { useEffect, useState } from "react";
import { Calendar, RotateCcw, Save } from "lucide-react";
import { useApp } from "@/context/AppContext";
import Modal from "./ui/Modal";
import { DEFAULT_NIS_DAYS } from "@/utils/loanEngine";

const NIS_ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0];

interface NisCalendarModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSaveSuccess?: () => void;
}

export default function NisCalendarModal({ isOpen, onClose, onSaveSuccess }: NisCalendarModalProps) {
    const { nisCalendar, salvarCalendarioNis } = useApp();

    const [draft, setDraft] = useState<Record<number, string>>({});
    const [recalcularAtivos, setRecalcularAtivos] = useState(true);
    const [saving, setSaving] = useState(false);

    // CORRIGIDO P1: só inicializa o rascunho quando o modal ABRE (não apaga edições se Realtime disparar!)
    useEffect(() => {
        if (!isOpen) return;
        const next: Record<number, string> = {};
        for (const nis of NIS_ORDER) {
            next[nis] = String(nisCalendar[nis] ?? DEFAULT_NIS_DAYS[nis]);
        }
        setDraft(next);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen]);

    const handleResetDefaults = () => {
        const next: Record<number, string> = {};
        for (const nis of NIS_ORDER) {
            next[nis] = String(DEFAULT_NIS_DAYS[nis]);
        }
        setDraft(next);
    };

    const handleBlur = (nis: number) => {
        const parsed = Math.floor(Number(draft[nis]));
        const clamped = Number.isFinite(parsed) && parsed >= 1 ? Math.min(31, parsed) : DEFAULT_NIS_DAYS[nis];
        setDraft((prev) => ({ ...prev, [nis]: String(clamped) }));
    };

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        try {
            const payload: Record<number, number> = {};
            for (const nis of NIS_ORDER) {
                const parsed = Math.floor(Number(draft[nis]));
                payload[nis] = Number.isFinite(parsed) && parsed >= 1 ? Math.min(31, parsed) : DEFAULT_NIS_DAYS[nis];
            }

            await salvarCalendarioNis(payload, recalcularAtivos);
            onSaveSuccess?.();
            onClose();
        } catch {
            // Toast já exibido pelo AppContext
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title="Calendário NIS — Dias de Recebimento"
            subtitle="Configure o dia padrão de pagamento por dígito final do NIS. Meses com menos dias (ex: Fevereiro) são ajustados automaticamente para o último dia civil do mês."
            size="md"
            disableBackdropClose={saving}
            footer={
                <>
                    <button
                        type="button"
                        onClick={handleResetDefaults}
                        className="btn btn-ghost btn-sm"
                        style={{ marginRight: "auto" }}
                        disabled={saving}
                    >
                        <RotateCcw size={14} /> Restaurar Padrão
                    </button>
                    <button type="button" onClick={onClose} className="btn btn-secondary" disabled={saving}>
                        Cancelar
                    </button>
                    <button type="submit" form="nis-calendar-form" className="btn btn-primary" disabled={saving}>
                        <Save size={15} />
                        {saving ? "Salvando..." : "Salvar Calendário"}
                    </button>
                </>
            }
        >
            <form id="nis-calendar-form" onSubmit={handleSave} style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
                <div
                    style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))",
                        gap: "0.75rem",
                    }}
                >
                    {NIS_ORDER.map((nis) => (
                        <div
                            key={nis}
                            className="card-subtle"
                            style={{
                                padding: "0.75rem",
                                display: "flex",
                                flexDirection: "column",
                                gap: "0.45rem",
                            }}
                        >
                            <label
                                htmlFor={`nis-input-${nis}`}
                                style={{
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "space-between",
                                    fontSize: "0.76rem",
                                    fontWeight: 700,
                                    color: "var(--text-secondary)",
                                }}
                            >
                                <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
                                    <Calendar size={13} className="text-accent" /> Final {nis}
                                </span>
                                <span className="text-muted">Dia</span>
                            </label>
                            <input
                                id={`nis-input-${nis}`}
                                type="text"
                                inputMode="numeric"
                                maxLength={2}
                                value={draft[nis] ?? ""}
                                onChange={(e) => {
                                    const digits = e.target.value.replace(/\D/g, "").slice(0, 2);
                                    setDraft((prev) => ({ ...prev, [nis]: digits }));
                                }}
                                onBlur={() => handleBlur(nis)}
                                className="input mono"
                                style={{ textAlign: "center", fontWeight: 700, padding: "0.5rem" }}
                            />
                        </div>
                    ))}
                </div>

                <label
                    className="card-subtle"
                    style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "0.65rem",
                        cursor: "pointer",
                        fontSize: "0.84rem",
                    }}
                >
                    <input
                        type="checkbox"
                        checked={recalcularAtivos}
                        onChange={(e) => setRecalcularAtivos(e.target.checked)}
                    />
                    <span>
                        <strong>Reagendar parcelas pendentes</strong> de contratos Cartão NIS ativos automaticamente conforme os novos dias.
                    </span>
                </label>
            </form>
        </Modal>
    );
}
