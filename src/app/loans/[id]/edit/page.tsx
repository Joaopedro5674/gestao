"use client";

import React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Banknote } from "lucide-react";
import { useApp } from "@/context/AppContext";
import LoanForm from "@/components/LoanForm";

export default function EditLoanPage() {
    const params = useParams();
    const id = String(params?.id || "");
    const { emprestimos, loading } = useApp();

    const loan = emprestimos.find((e) => e.id === id);

    if (loading) {
        return (
            <div className="page-shell page-shell-narrow">
                <div className="skeleton" style={{ height: 48, width: 220, marginBottom: 20 }} />
                <div className="skeleton" style={{ height: 400 }} />
            </div>
        );
    }

    if (!loan) {
        return (
            <div className="page-shell page-shell-narrow">
                <div className="empty-state">
                    <div className="empty-state-icon">
                        <Banknote size={22} />
                    </div>
                    <div style={{ fontWeight: 700 }}>Empréstimo não encontrado</div>
                    <Link href="/loans" className="btn btn-primary btn-sm" style={{ marginTop: "0.5rem" }}>
                        <ArrowLeft size={15} /> Voltar para Empréstimos
                    </Link>
                </div>
            </div>
        );
    }

    return <LoanForm key={loan.id} mode="edit" loan={loan} />;
}
