/**
 * Formatadores e parsers monetários, numéricos e de contato no padrão PT-BR.
 */

const brlFormatter = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
});

const brlCompactFormatter = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    notation: 'compact',
    maximumFractionDigits: 1,
});

export function roundMoney(value: number): number {
    if (!Number.isFinite(value)) return 0;
    const sign = value < 0 ? -1 : 1;
    const abs = Math.abs(value);
    const rounded = Number(Math.round(Number(`${abs}e2`)) + 'e-2');
    return rounded === 0 ? 0 : sign * rounded;
}

export function formatBRL(
    value: number,
    options?: { hide?: boolean; showSign?: boolean; compact?: boolean }
): string {
    if (options?.hide) return 'R$ •••••';
    const safe = Number.isFinite(value) ? value : 0;
    const formatted = options?.compact
        ? brlCompactFormatter.format(safe)
        : brlFormatter.format(safe);

    if (options?.showSign && safe > 0) {
        return `+${formatted}`;
    }
    return formatted;
}

export function formatPercent(value: number, decimals: number = 2): string {
    const safe = Number.isFinite(value) ? value : 0;
    return `${safe.toFixed(decimals).replace('.', ',')}%`;
}

/**
 * Formata string de entrada monetária aceitando digitação natural com vírgula ou ponto decimal.
 * Ex: "1500.50" -> "1.500,50" | "1.500,5" -> "1.500,5" | "1000" -> "1.000"
 */
export function formatCurrencyInput(raw: string): string {
    if (!raw) return '';
    const cleaned = raw.replace(/[^\d.,]/g, '');
    if (!cleaned) return '';

    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');

    let intPart = '';
    let decPart: string | null = null;

    if (lastComma > -1) {
        // Vírgula é sempre separador decimal em PT-BR
        intPart = cleaned.slice(0, lastComma).replace(/\D/g, '');
        decPart = cleaned.slice(lastComma + 1).replace(/\D/g, '').slice(0, 2);
    } else if (lastDot > -1) {
        const afterDot = cleaned.slice(lastDot + 1);
        const dotCount = (cleaned.match(/\./g) || []).length;
        // Se há apenas 1 ponto e 1 ou 2 dígitos depois, trata como decimal (ex: 1500.50)
        // Se há 3 dígitos depois (ex: 1.000), trata como separador de milhar
        if (dotCount === 1 && afterDot.length <= 2) {
            intPart = cleaned.slice(0, lastDot).replace(/\D/g, '');
            decPart = afterDot.replace(/\D/g, '').slice(0, 2);
        } else {
            intPart = cleaned.replace(/\D/g, '');
        }
    } else {
        intPart = cleaned.replace(/\D/g, '');
    }

    intPart = intPart.replace(/^0+(?=\d)/, '');
    const formattedInt = intPart ? intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.') : (decPart !== null ? '0' : '');

    return decPart !== null ? `${formattedInt},${decPart}` : formattedInt;
}

/**
 * Converte texto monetário PT-BR ou US ("1.000,50", "1.000", "1500.50") para número seguro.
 */
export function parseCurrencyInput(value: string | number): number {
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (!value) return 0;
    const str = String(value).replace(/R\$|\s/g, '').trim();
    if (!str) return 0;

    if (str.includes(',')) {
        const normalized = str.replace(/\./g, '').replace(',', '.');
        const parsed = parseFloat(normalized);
        return Number.isFinite(parsed) ? roundMoney(parsed) : 0;
    }

    // Sem vírgula: distinguir "1.000" (milhar) de "1500.50" (decimal)
    const parts = str.split('.');
    if (parts.length === 2 && parts[1].length <= 2) {
        const parsed = parseFloat(str);
        return Number.isFinite(parsed) ? roundMoney(parsed) : 0;
    }

    const normalized = str.replace(/\./g, '');
    const parsed = parseFloat(normalized);
    return Number.isFinite(parsed) ? roundMoney(parsed) : 0;
}

export function formatNumberToInput(value?: number | null): string {
    if (value === undefined || value === null || !Number.isFinite(value)) return '';
    return value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatPhoneBR(raw: string): string {
    const digits = (raw || '').replace(/\D/g, '').slice(0, 11);
    if (digits.length === 0) return '';
    if (digits.length <= 2) return `(${digits}`;
    if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
    if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

export function getWhatsAppUrl(phone?: string | null, message?: string): string | null {
    const digits = (phone || '').replace(/\D/g, '');
    if (digits.length < 10) return null;
    const full = digits.startsWith('55') ? digits : `55${digits}`;
    const query = message ? `?text=${encodeURIComponent(message)}` : '';
    return `https://wa.me/${full}${query}`;
}
