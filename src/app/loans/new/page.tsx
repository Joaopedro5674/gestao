"use client";

import React, { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import LoanForm, { type LoanFormPrefill } from "@/components/LoanForm";

function NewLoanInner() {
    const searchParams = useSearchParams();
    const rawType = searchParams?.get("type");
    const initialModality: "antecipado" | "mensal" | "cartao" =
        rawType === "cartao"
            ? "cartao"
            : rawType === "antecipado"
                ? "antecipado"
                : "mensal";

    const prefill: LoanFormPrefill | undefined = searchParams?.get("prefill") === "1"
        ? {
              clienteNome: searchParams.get("cliente") || undefined,
              valor: searchParams.get("valor") || undefined,
              taxa: searchParams.get("taxa") || undefined,
              dataInicio: searchParams.get("inicio") || undefined,
              dataFim: searchParams.get("fim") || undefined,
              cobrancaMensal: searchParams.get("mensal") === "1",
              jurosAntecipados: searchParams.get("antecipado") === "1",
              retirada: searchParams.get("retirada") || undefined,
              meses: searchParams.get("meses") ? Number(searchParams.get("meses")) : undefined,
              nis: searchParams.get("nis") !== null ? Number(searchParams.get("nis")) : undefined,
              telefone: searchParams.get("tel") || undefined,
              numeroCheque: searchParams.get("cheque") || undefined,
              observacoes: searchParams.get("obs") || undefined,
          }
        : undefined;

    return (
        <LoanForm
            key={`${initialModality}-${searchParams?.toString() || ""}`}
            mode="create"
            initialModality={initialModality}
            prefill={prefill}
        />
    );
}

export default function NewLoanPage() {
    return (
        <Suspense
            fallback={
                <div className="page-shell page-shell-narrow">
                    <div className="skeleton" style={{ height: 420 }} />
                </div>
            }
        >
            <NewLoanInner />
        </Suspense>
    );
}
