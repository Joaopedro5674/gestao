"use client";

import React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Building2, ArrowLeft } from "lucide-react";
import { useApp } from "@/context/AppContext";
import PropertyForm from "@/components/PropertyForm";

export default function EditPropertyPage() {
    const params = useParams();
    const id = String(params?.id || "");
    const { imoveis, loading } = useApp();

    const property = imoveis.find((i) => i.id === id);

    if (loading) {
        return (
            <div className="page-shell page-shell-narrow">
                <div className="skeleton" style={{ height: 48, width: 220, marginBottom: 20 }} />
                <div className="skeleton" style={{ height: 380 }} />
            </div>
        );
    }

    if (!property) {
        return (
            <div className="page-shell page-shell-narrow">
                <div className="empty-state">
                    <div className="empty-state-icon">
                        <Building2 size={22} />
                    </div>
                    <div style={{ fontWeight: 700 }}>Imóvel não encontrado</div>
                    <p style={{ fontSize: "0.86rem" }}>Este registro pode ter sido removido ou o endereço está incorreto.</p>
                    <Link href="/properties" className="btn btn-primary btn-sm" style={{ marginTop: "0.5rem" }}>
                        <ArrowLeft size={15} /> Voltar para Imóveis
                    </Link>
                </div>
            </div>
        );
    }

    return <PropertyForm mode="edit" property={property} />;
}
