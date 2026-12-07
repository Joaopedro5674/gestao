"use client";

import React, { useEffect, useId, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import styles from "./Modal.module.css";

const emptySubscribe = () => () => {};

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

    useEffect(() => {
        if (!isOpen) return;

        const prevOverflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !disableBackdropClose) {
                onClose();
            }
        };

        window.addEventListener("keydown", handleKeyDown);
        return () => {
            document.body.style.overflow = prevOverflow;
            window.removeEventListener("keydown", handleKeyDown);
        };
    }, [isOpen, onClose, disableBackdropClose]);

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
                        onClick={onClose}
                        className={styles.closeBtn}
                        aria-label="Fechar janela"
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
