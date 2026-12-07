import * as XLSX from "xlsx";

export type ExportRow = Record<string, string | number | boolean | null | undefined>;

/**
 * Mitiga CSV/Excel Formula Injection neutralizando células que começam com =, +, -, @ ou tab.
 */
function sanitizeCellValue(value: unknown): string | number {
    if (value === null || value === undefined) return "";
    if (typeof value === "number") return Number.isFinite(value) ? value : 0;
    const str = String(value);
    if (/^[=+\-@\t\r]/.test(str)) {
        return `'${str}`;
    }
    return str;
}

function sanitizeSheetName(name: string): string {
    const cleaned = name.replace(/[\\/?*[\]:]/g, " ").trim();
    return (cleaned || "Dados").slice(0, 31);
}

/**
 * Exporta array de objetos para CSV compatível com Excel PT-BR (BOM UTF-8 + separador `;`)
 * e revoga o ObjectURL imediatamente após download (sem memory leak).
 */
export function exportToCSV(data: ExportRow[], filename: string) {
    if (!data || data.length === 0) return;

    const headers = Object.keys(data[0]);
    const csvLines: string[] = [
        headers.map((h) => `"${String(h).replace(/"/g, '""')}"`).join(";"),
    ];

    for (const row of data) {
        const line = headers
            .map((h) => {
                const safe = sanitizeCellValue(row[h]);
                const text = typeof safe === "number" ? String(safe).replace(".", ",") : String(safe);
                return `"${text.replace(/"/g, '""')}"`;
            })
            .join(";");
        csvLines.push(line);
    }

    // BOM UTF-8 garante acentuação perfeita no Excel PT-BR
    const blob = new Blob(["\uFEFF" + csvLines.join("\r\n")], {
        type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Exporta múltiplas abas para planilha Excel (.xlsx) com sanitização de fórmulas e nomes de abas.
 */
export function exportToExcel(
    sheets: Array<{ name: string; data: ExportRow[] }>,
    filename: string
) {
    const wb = XLSX.utils.book_new();
    const usedNames = new Set<string>();

    for (const sheet of sheets) {
        let safeName = sanitizeSheetName(sheet.name);
        if (usedNames.has(safeName)) {
            safeName = `${safeName.slice(0, 28)}_${usedNames.size + 1}`;
        }
        usedNames.add(safeName);

        const sanitizedRows = sheet.data.map((row) => {
            const out: Record<string, string | number> = {};
            for (const [k, v] of Object.entries(row)) {
                out[k] = sanitizeCellValue(v);
            }
            return out;
        });

        const ws = XLSX.utils.json_to_sheet(sanitizedRows);
        XLSX.utils.book_append_sheet(wb, ws, safeName);
    }

    const finalName = filename.endsWith(".xlsx") ? filename : `${filename}.xlsx`;
    XLSX.writeFile(wb, finalName);
}
