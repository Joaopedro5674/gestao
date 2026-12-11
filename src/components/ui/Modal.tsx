"use client";

import React, { useEffect, useId, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import styles from "./Modal.module.css";

const emptySubscribe = () => () => {};
let openModalCount = 0;

interface ModalProps {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    subtitle?: string;
    size?: "sm" | "md" | "lg" | "xl";
    footer?: React.ReactNode;
    children: React.ReactNode;
    disableBackdropClose?: boolean;
}

export default function Modal({
    isOpen,
    onClose,
    title,
    subtitle,
    size = "md",
    footer,
    children,
    disableBackdropClose = false,
}: ModalProps) {
    const mounted = useSyncExternalStore(
        emptySubscribe,
        () => true,
        () => false
    );
    const titleId = useId();
    const dialogRef = useRef<HTMLDivElement | null>(null);
    const onCloseRef = useRef(onClose);
    const disableCloseRef = useRef(disableBackdropClose);

    useEffect(() => {
        onCloseRef.current = onClose;
        disableCloseRef.current = disableBackdropClose;
    }, [onClose, disableBackdropClose]);

    // Isolado em [isOpen] para NUNCA roubar o foco durante digitação quando o pai passa onClose inline
    useEffect(() => {
        if (!isOpen) return;

        const previouslyFocused = document.activeElement as HTMLElement | null;
        openModalCount += 1;
        if (openModalCount === 1) {
            document.body.style.overflow = "hidden";
        }

        // Move foco inicial para dentro do modal apenas na abertura
        const focusTimer = setTimeout(() => {
            if (dialogRef.current && !dialogRef.current.contains(document.activeElement)) {
                const firstFocusable = dialogRef.current.querySelector<HTMLElement>(
                    'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])'
                );
                firstFocusable?.focus();
            }
        }, 20);

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !disableCloseRef.current) {
                onCloseRef.current();
                return;
            }
            // Focus trap simples dentro do diálogo
            if (e.key === "Tab" && dialogRef.current) {
                const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
                    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
                );
                if (focusables.length === 0) return;
                const first = focusables[0];
                const last = focusables[focusables.length - 1];
                if (e.shiftKey && document.activeElement === first) {
                    e.preventDefault();
                    last.focus();
                } else if (!e.shiftKey && document.activeElement === last) {
                    e.preventDefault();
                    first.focus();
                }
            }
        };

        window.addEventListener("keydown", handleKeyDown);
        return () => {
            clearTimeout(focusTimer);
            openModalCount = Math.max(0, openModalCount - 1);
            if (openModalCount === 0) {
                document.body.style.overflow = "";
            }
            window.removeEventListener("keydown", handleKeyDown);
            previouslyFocused?.focus?.();
        };
    }, [isOpen]);

    if (!isOpen || !mounted) return null;

    return createPortal(
        <div
            className={styles.backdrop}
            onClick={(e) => {
                if (e.target === e.currentTarget && !disableBackdropClose) {
                    onClose();
                }
            }}
        >
            <div
                ref={dialogRef}
                className={`${styles.dialog} ${styles[size]}`}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
            >
                <div className={styles.header}>
                    <div>
                        <h3 id={titleId} className={styles.title}>
                            {title}
                        </h3>
                        {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
                    </div>
                    <button
                        type="button"
                        onClick={() => {
                            if (!disableBackdropClose) onClose();
                        }}
                        disabled={disableBackdropClose}
                        className={styles.closeBtn}
                        aria-label="Fechar janela"
                        style={disableBackdropClose ? { opacity: 0.4, cursor: "not-allowed" } : undefined}
                    >
                        <X size={18} />
                    </button>
                </div>

                <div className={styles.body}>{children}</div>

                {footer && <div className={styles.footer}>{footer}</div>}
            </div>
        </div>,
        document.body
    );
}
