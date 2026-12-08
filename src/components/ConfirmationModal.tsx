"use client";

import React from "react";
import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import Modal from "./ui/Modal";

interface ConfirmationModalProps {
    isOpen: boolean;
    onClose: () => void;
    onConfirm: () => void | Promise<void>;
    title: string;
    message?: string;
    description?: string;
    confirmText?: string;
    cancelText?: string;
    variant?: "primary" | "success" | "danger" | "warning";
    type?: "primary" | "success" | "danger" | "warning";
    isLoading?: boolean;
}

export default function ConfirmationModal({
    isOpen,
    onClose,
    onConfirm,
    title,
    message,
    description,
    confirmText = "Confirmar",
    cancelText = "Cancelar",
    variant,
    type,
    isLoading = false,
}: ConfirmationModalProps) {
    const effectiveVariant = variant ?? type ?? "primary";
    const effectiveMessage = message ?? description ?? "";
    const confirmBtnClass =
        effectiveVariant === "danger"
            ? "btn-danger"
            : effectiveVariant === "success"
                ? "btn-success"
                : "btn-primary";

    const Icon =
        effectiveVariant === "danger" || effectiveVariant === "warning"
            ? AlertTriangle
            : effectiveVariant === "success"
                ? CheckCircle2
                : Info;

    const iconColor =
        effectiveVariant === "danger"
            ? "var(--danger)"
            : effectiveVariant === "warning"
                ? "var(--warning)"
                : effectiveVariant === "success"
                    ? "var(--success)"
                    : "var(--accent-primary-hover)";

    const handleConfirm = async () => {
        try {
            await onConfirm();
        } catch {
            // Erros já tratados e exibidos via toast pelo caller/AppContext
        }
    };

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
                        onClick={() => void handleConfirm()}
                        className={`btn ${confirmBtnClass}`}
                        disabled={isLoading}
                    >
                        {isLoading ? "Processando..." : confirmText}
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
                        background: "rgba(255,255,255,0.04)",
                        border: "1px solid var(--border-subtle)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        color: iconColor,
                        flexShrink: 0,
                    }}
                >
                    <Icon size={20} />
                </div>
                <p style={{ fontSize: "0.9rem", color: "var(--text-secondary)", lineHeight: 1.55 }}>{effectiveMessage}</p>
            </div>
        </Modal>
    );
}
