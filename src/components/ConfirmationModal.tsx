"use client";

import React from "react";
import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import Modal from "./ui/Modal";

interface ConfirmationModalProps {
    isOpen: boolean;
    onClose: () => void;
    onConfirm: () => void | Promise<void>;
    title: string;
    description: string;
    confirmText?: string;
    cancelText?: string;
    type?: "success" | "warning" | "danger" | "info";
    isLoading?: boolean;
}

export default function ConfirmationModal({
    isOpen,
    onClose,
    onConfirm,
    title,
    description,
    confirmText = "Confirmar",
    cancelText = "Cancelar",
    type = "success",
    isLoading = false,
}: ConfirmationModalProps) {
    const btnClass =
        type === "danger"
            ? "btn btn-danger"
            : type === "warning"
                ? "btn btn-warning"
                : type === "info"
                    ? "btn btn-primary"
                    : "btn btn-success";

    const badgeClass =
        type === "danger"
            ? "badge-danger"
            : type === "warning"
                ? "badge-warning"
                : type === "info"
                    ? "badge-info"
                    : "badge-success";

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={title}
            size="sm"
            disableBackdropClose={isLoading}
            footer={
                <>
                    <button type="button" onClick={onClose} className="btn btn-secondary" disabled={isLoading}>
                        {cancelText}
                    </button>
                    <button
                        type="button"
                        onClick={() => void onConfirm()}
                        className={btnClass}
                        disabled={isLoading}
                    >
                        {isLoading ? "Processando..." : confirmText}
                    </button>
                </>
            }
        >
            <div style={{ display: "flex", alignItems: "flex-start", gap: "0.9rem" }}>
                <div
                    className={`badge ${badgeClass}`}
                    style={{ width: 42, height: 42, borderRadius: "0.8rem", justifyContent: "center", flexShrink: 0, padding: 0 }}
                >
                    {type === "danger" || type === "warning" ? (
                        <AlertTriangle size={20} />
                    ) : type === "info" ? (
                        <Info size={20} />
                    ) : (
                        <CheckCircle2 size={20} />
                    )}
                </div>
                <p style={{ color: "var(--text-secondary)", fontSize: "0.92rem", lineHeight: 1.55, marginTop: "0.15rem" }}>
                    {description}
                </p>
            </div>
        </Modal>
    );
}
