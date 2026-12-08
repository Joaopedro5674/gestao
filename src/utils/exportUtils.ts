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
 * Exporta array de objetos para CSV compatível com Excel PT-BR (BOM UTF-8 + separador `;`).
 * Retorna `true` se o arquivo foi gerado, ou `false` se o array estiver vazio.
 * Números não recebem aspas para manter fórmulas SOMA() funcionando no Excel/Sheets.
 */
export function exportToCSV(data: ExportRow[], filename: string): boolean {
    if (!data || data.length === 0) return false;

    const headerSet = new Set<string>();
    for (const row of data) {
        for (const k of Object.keys(row)) headerSet.add(k);
    }
    const headers = Array.from(headerSet);

    const csvLines: string[] = [
        headers.map((h) => `"${String(h).replace(/"/g, '""')}"`).join(";"),
    ];

    for (const row of data) {
        const line = headers
            .map((h) => {
                const safe = sanitizeCellValue(row[h]);
                if (typeof safe === "number") {
                    return String(safe).replace(".", ",");
                }
                return `"${String(safe).replace(/"/g, '""')}"`;
            })
            .join(";");
        csvLines.push(line);
    }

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
    return true;
}

/**
 * Exporta múltiplas abas para planilha Excel (.xlsx) com sanitização de fórmulas,
 * preservação de cabeçalhos em abas vazias, larguras automáticas e formato monetário BRL.
 */
export function exportToExcel(
    sheets: Array<{ name: string; data: ExportRow[]; headers?: string[] }>,
    filename: string
): boolean {
    if (!sheets || sheets.length === 0) return false;

    const wb = XLSX.utils.book_new();
    const usedNames = new Set<string>();

    for (const sheet of sheets) {
        const baseName = sanitizeSheetName(sheet.name);
        let safeName = baseName;
        let suffix = 2;
        while (usedNames.has(safeName)) {
            safeName = `${baseName.slice(0, 28)}_${suffix}`;
            suffix += 1;
        }
        usedNames.add(safeName);

        const sanitizedRows = sheet.data.map((row) => {
            const out: Record<string, string | number> = {};
            for (const [k, v] of Object.entries(row)) {
                out[k] = sanitizeCellValue(v);
            }
            return out;
        });

        let ws: XLSX.WorkSheet;
        if (sanitizedRows.length > 0) {
            ws = XLSX.utils.json_to_sheet(sanitizedRows);
        } else if (sheet.headers && sheet.headers.length > 0) {
            ws = XLSX.utils.aoa_to_sheet([sheet.headers]);
        } else {
            ws = XLSX.utils.aoa_to_sheet([["Sem registros no período"]]);
        }

        // Auto-ajuste de largura das colunas e formato monetário em colunas R$
        const colHeaders =
            sanitizedRows.length > 0
                ? Object.keys(sanitizedRows[0])
                : sheet.headers || ["Info"];

        ws["!cols"] = colHeaders.map((h) => {
            let maxLen = h.length + 3;
            for (const r of sanitizedRows.slice(0, 200)) {
                const len = String(r[h] ?? "").length + 2;
                if (len > maxLen) maxLen = len;
            }
            return { wch: Math.min(44, Math.max(12, maxLen)) };
        });

        if (sanitizedRows.length > 0 && ws["!ref"]) {
            const range = XLSX.utils.decode_range(ws["!ref"]);
            for (let c = 0; c < colHeaders.length; c++) {
                const isMoneyCol = /\(R\$\)/i.test(colHeaders[c]);
                if (!isMoneyCol) continue;
                for (let r = 1; r <= range.e.r; r++) {
                    const addr = XLSX.utils.encode_cell({ r, c });
                    const cell = ws[addr];
                    if (cell && typeof cell.v === "number") {
                        cell.z = 'R$ #,##0.00';
                    }
                }
            }
        }

        XLSX.utils.book_append_sheet(wb, ws, safeName);
    }

    const finalName = filename.endsWith(".xlsx") ? filename : `${filename}.xlsx`;
    XLSX.writeFile(wb, finalName);
    return true;
}
