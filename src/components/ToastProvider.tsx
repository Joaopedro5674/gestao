"use client";

import React, { createContext, useContext, useState, useCallback } from "react";
import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";

type ToastType = "success" | "error" | "info";

interface ToastItem {
    id: number;
    message: string;
    type: ToastType;
}

interface ToastContextType {
    showToast: (message: string, type?: ToastType) => void;
}

const ToastContext = createContext<ToastContextType | undefined>(undefined);

export function ToastProvider({ children }: { children: React.ReactNode }) {
    const [toasts, setToasts] = useState<ToastItem[]>([]);

    const dismiss = useCallback((id: number) => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
    }, []);

    const showToast = useCallback((message: string, type: ToastType = "success") => {
        const id = Date.now() + Math.floor(Math.random() * 1000);
        setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
        setTimeout(() => {
            setToasts((prev) => prev.filter((t) => t.id !== id));
        }, 3800);
    }, []);

    return (
        <ToastContext.Provider value={{ showToast }}>
            {children}
            {toasts.length > 0 && (
                <div
                    role="status"
                    aria-live="polite"
                    style={{
                        position: "fixed",
                        bottom: "calc(82px + env(safe-area-inset-bottom))",
                        right: "1rem",
                        left: "1rem",
                        maxWidth: "400px",
                        marginLeft: "auto",
                        zIndex: 1100,
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.5rem",
                        pointerEvents: "none",
                    }}
                >
                    {toasts.map((toast) => {
                        const accentColor =
                            toast.type === "error"
                                ? "var(--danger)"
                                : toast.type === "info"
                                    ? "var(--info)"
                                    : "var(--success)";
                        const borderColor =
                            toast.type === "error"
                                ? "var(--danger-border)"
                                : toast.type === "info"
                                    ? "var(--info-border)"
                                    : "var(--success-border)";

                        return (
                            <div
                                key={toast.id}
                                style={{
                                    pointerEvents: "auto",
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "space-between",
                                    gap: "0.75rem",
                                    padding: "0.85rem 1rem",
                                    borderRadius: "0.85rem",
                                    background: "rgba(23, 28, 40, 0.96)",
                                    backdropFilter: "blur(14px)",
                                    border: `1px solid ${borderColor}`,
                                    boxShadow: "var(--shadow-lg)",
                                    color: "var(--text-primary)",
                                    fontSize: "0.86rem",
                                    fontWeight: 500,
                                    animation: "fadeInUp 0.2s ease-out",
                                }}
                            >
                                <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                                    {toast.type === "error" ? (
                                        <AlertCircle size={18} style={{ color: accentColor, flexShrink: 0 }} />
                                    ) : toast.type === "info" ? (
                                        <Info size={18} style={{ color: accentColor, flexShrink: 0 }} />
                                    ) : (
                                        <CheckCircle2 size={18} style={{ color: accentColor, flexShrink: 0 }} />
                                    )}
                                    <span>{toast.message}</span>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => dismiss(toast.id)}
                                    aria-label="Fechar notificação"
                                    style={{
                                        color: "var(--text-muted)",
                                        cursor: "pointer",
                                        display: "flex",
                                        padding: "2px",
                                    }}
                                >
                                    <X size={15} />
                                </button>
                            </div>
                        );
                    })}
                </div>
            )}
        </ToastContext.Provider>
    );
}

export function useToast() {
    const context = useContext(ToastContext);
    if (!context) {
        throw new Error("useToast must be used within a ToastProvider");
    }
    return context;
}
