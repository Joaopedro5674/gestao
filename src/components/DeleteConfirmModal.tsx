"use client";

import React from "react";
import { Trash2 } from "lucide-react";
import Modal from "./ui/Modal";

interface DeleteConfirmModalProps {
    isOpen: boolean;
    onClose: () => void;
    onConfirm: () => void | Promise<void>;
    title?: string;
    message?: string;
    itemName?: string;
    description?: string;
    isDeleting?: boolean;
}

export default function DeleteConfirmModal({
    isOpen,
    onClose,
    onConfirm,
    title,
    message,
    itemName,
    description,
    isDeleting = false,
}: DeleteConfirmModalProps) {
    const resolvedTitle = title || (itemName ? `Excluir ${itemName}` : "Confirmar Exclusão");
    const resolvedMessage =
        message ||
        description ||
        "Esta ação é permanente e não poderá ser desfeita.";

    const handleConfirm = async () => {
        try {
            await onConfirm();
        } catch {
            // Erro já tratado pelo caller/toast
        }
    };

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={resolvedTitle}
            size="sm"
            disableBackdropClose={isDeleting}
            footer={
                <>
                    <button type="button" onClick={onClose} className="btn btn-secondary" disabled={isDeleting}>
                        Cancelar
                    </button>
                    <button
                        type="button"
                        onClick={() => void handleConfirm()}
                        className="btn btn-danger"
                        disabled={isDeleting}
                    >
                        <Trash2 size={15} />
                        {isDeleting ? "Excluindo..." : "Sim, Excluir"}
                    </button>
                </>
            }
        >
            <div style={{ display: "flex", gap: "0.85rem", alignItems: "flex-start" }}>
                <div
                    style={{
                        width: 40,
                        height: 40,
                        borderRadius: "0.75rem",
                        background: "var(--danger-soft)",
                        border: "1px solid var(--danger-border)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        color: "var(--danger)",
                        flexShrink: 0,
                    }}
                >
                    <Trash2 size={19} />
                </div>
                <p style={{ fontSize: "0.9rem", color: "var(--text-secondary)", lineHeight: 1.55 }}>{resolvedMessage}</p>
            </div>
        </Modal>
    );
}
