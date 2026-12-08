"use client";

import React, { createContext, useContext, useState, useCallback, useRef, useEffect } from "react";
import { CheckCircle2, AlertCircle, AlertTriangle, Info, X } from "lucide-react";

type ToastType = "success" | "error" | "info" | "warning";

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
    const counterRef = useRef(0);
    const timersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

    const dismiss = useCallback((id: number) => {
        const timer = timersRef.current.get(id);
        if (timer) {
            clearTimeout(timer);
            timersRef.current.delete(id);
        }
        setToasts((prev) => prev.filter((t) => t.id !== id));
    }, []);

    const showToast = useCallback((message: string, type: ToastType = "success") => {
        const id = ++counterRef.current;
        setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
        const timer = setTimeout(() => {
            timersRef.current.delete(id);
            setToasts((prev) => prev.filter((t) => t.id !== id));
        }, type === "error" ? 5000 : 3800);
        timersRef.current.set(id, timer);
    }, []);

    useEffect(() => {
        const map = timersRef.current;
        return () => {
            for (const timer of map.values()) clearTimeout(timer);
            map.clear();
        };
    }, []);

    return (
        <ToastContext.Provider value={{ showToast }}>
            {children}
            {toasts.length > 0 && (
                <div className="toast-stack" aria-live="polite">
                    {toasts.map((toast) => {
                        const accentColor =
                            toast.type === "error"
                                ? "var(--danger)"
                                : toast.type === "warning"
                                    ? "var(--warning)"
                                    : toast.type === "info"
                                        ? "var(--info)"
                                        : "var(--success)";
                        const borderColor =
                            toast.type === "error"
                                ? "var(--danger-border)"
                                : toast.type === "warning"
                                    ? "var(--warning-border)"
                                    : toast.type === "info"
                                        ? "var(--info-border)"
                                        : "var(--success-border)";

                        return (
                            <div
                                key={toast.id}
                                role={toast.type === "error" ? "alert" : "status"}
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
                                    ) : toast.type === "warning" ? (
                                        <AlertTriangle size={18} style={{ color: accentColor, flexShrink: 0 }} />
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
