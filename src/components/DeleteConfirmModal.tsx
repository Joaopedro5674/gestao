"use client";

import React from "react";
import { Trash2 } from "lucide-react";
import Modal from "./ui/Modal";

interface DeleteConfirmModalProps {
    isOpen: boolean;
    onClose: () => void;
    onConfirm: () => void | Promise<void>;
    title?: string;
    description?: string;
    itemName?: string;
    isDeleting?: boolean;
}

export default function DeleteConfirmModal({
    isOpen,
    onClose,
    onConfirm,
    title = "Confirmar Exclusão",
    description,
    itemName,
    isDeleting = false,
}: DeleteConfirmModalProps) {
    const message =
        description ||
        (itemName
            ? `Tem certeza que deseja excluir "${itemName}"? Esta ação não poderá ser desfeita.`
            : "Tem certeza que deseja excluir este registro? Esta ação é permanente.");

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={title}
            size="sm"
            disableBackdropClose={isDeleting}
            footer={
                <>
                    <button type="button" onClick={onClose} className="btn btn-secondary" disabled={isDeleting}>
                        Cancelar
                    </button>
                    <button
                        type="button"
                        onClick={() => void onConfirm()}
                        className="btn btn-danger"
                        disabled={isDeleting}
                    >
                        <Trash2 size={15} />
                        {isDeleting ? "Excluindo..." : "Excluir"}
                    </button>
                </>
            }
        >
            <div style={{ display: "flex", alignItems: "flex-start", gap: "0.9rem" }}>
                <div
                    className="badge badge-danger"
                    style={{ width: 42, height: 42, borderRadius: "0.8rem", justifyContent: "center", flexShrink: 0, padding: 0 }}
                >
                    <Trash2 size={20} />
                </div>
                <p style={{ color: "var(--text-secondary)", fontSize: "0.92rem", lineHeight: 1.55, marginTop: "0.15rem" }}>
                    {message}
                </p>
            </div>
        </Modal>
    );
}
