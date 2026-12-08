/**
 * Formatadores e parsers monetários, numéricos, busca e contato no padrão PT-BR.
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

/**
 * Arredondamento monetário imune a notação científica (ex: 5.55e-17) e -0.
 */
export function roundMoney(value: number): number {
    if (!Number.isFinite(value)) return 0;
    const abs = Math.abs(value);
    if (abs < 1e-12) return 0;
    const sign = value < 0 ? -1 : 1;
    const rounded = Math.round((abs + Number.EPSILON) * 100) / 100;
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
 * Formata string de entrada monetária aceitando digitação natural PT-BR sem corromper Backspace.
 * - Vírgula é sempre separador decimal ("1.500,5" -> "1.500,5").
 * - Ponto só é tratado como decimal quando colado em formato US (ex: "1500.50" ou "0.50"),
 *   NUNCA quando é separador de milhar parcial ao apagar ("1.00" -> "100", "10.00" -> "1.000").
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
        intPart = cleaned.slice(0, lastComma).replace(/\D/g, '');
        decPart = cleaned.slice(lastComma + 1).replace(/\D/g, '').slice(0, 2);
    } else if (lastDot > -1) {
        const beforeDot = cleaned.slice(0, lastDot).replace(/\D/g, '');
        const afterDot = cleaned.slice(lastDot + 1).replace(/\D/g, '');
        const dotCount = (cleaned.match(/\./g) || []).length;

        // Só trata ponto como decimal se for claramente formato US ("1500.50" ou "0.50")
        const isUsDecimal =
            dotCount === 1 &&
            afterDot.length > 0 &&
            afterDot.length <= 2 &&
            (beforeDot.length > 3 || beforeDot === '0' || beforeDot === '');

        if (isUsDecimal) {
            intPart = beforeDot;
            decPart = afterDot;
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

    const parts = str.split('.');
    if (parts.length === 2 && parts[1].length <= 2 && (parts[0].length > 3 || parts[0] === '0' || parts[0] === '')) {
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
    let digits = (raw || '').replace(/\D/g, '');
    if (digits.length >= 12 && digits.startsWith('55')) {
        digits = digits.slice(2);
    }
    digits = digits.slice(0, 11);
    if (digits.length === 0) return '';
    if (digits.length <= 2) return `(${digits}`;
    if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
    if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

/**
 * Monta link wa.me seguro inclusive para telefones com DDD 55 (ex: (55) 99999-8888).
 */
export function getWhatsAppUrl(phone?: string | null, message?: string): string | null {
    const digits = (phone || '').replace(/\D/g, '');
    if (digits.length < 10) return null;
    const full = digits.length >= 12 && digits.startsWith('55') ? digits : `55${digits}`;
    const query = message ? `?text=${encodeURIComponent(message)}` : '';
    return `https://wa.me/${full}${query}`;
}

/**
 * Normaliza texto para busca sem acentos e case-insensitive.
 */
export function normalizeSearch(value?: string | null): string {
    if (!value) return '';
    return value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}
