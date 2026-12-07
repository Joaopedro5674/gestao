"use client";

import React, { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import LoanForm from "@/components/LoanForm";

function NewLoanInner() {
    const searchParams = useSearchParams();
    const typeParam = searchParams?.get("type") === "cartao" ? "cartao" : "comum";
    return <LoanForm mode="create" initialType={typeParam} />;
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
