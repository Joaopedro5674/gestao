"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";

/**
 * Rota legada /properties/[id]/details redireciona suavemente para a aba Contrato
 * unificada dentro de /properties/[id].
 */
export default function LegacyPropertyDetailsRedirect() {
    const params = useParams();
    const router = useRouter();
    const id = String(params?.id || "");

    useEffect(() => {
        if (id) {
            router.replace(`/properties/${id}?tab=contrato`);
        } else {
            router.replace("/properties");
        }
    }, [id, router]);

    return null;
}
