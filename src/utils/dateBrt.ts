/**
 * Utilitários centrais de data no fuso oficial do Brasil (America/Sao_Paulo).
 * Imune a bugs de UTC após 21h BRT, overflow de meses curtos e meia-noite "24:00".
 */

const BRT_TZ = 'America/Sao_Paulo';

export interface NowBRT {
    dateStr: string;      // YYYY-MM-DD
    year: number;
    month: number;        // 1..12
    day: number;          // 1..31
    yearMonth: string;    // YYYY-MM
    timeStr: string;      // HH:mm (00..23)
    dateObj: Date;        // Local noon date object for safe formatting
}

export function isValidYmd(ymd?: string | null): ymd is string {
    if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
    const [y, m, d] = ymd.split('-').map(Number);
    if (m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function getTodayBRT(referenceDate: Date = new Date()): string {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: BRT_TZ,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(referenceDate);
}

export function getNowBRT(referenceDate: Date = new Date()): NowBRT {
    const dateStr = getTodayBRT(referenceDate);
    const [year, month, day] = dateStr.split('-').map(Number);
    const timeStr = new Intl.DateTimeFormat('pt-BR', {
        timeZone: BRT_TZ,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    }).format(referenceDate);

    return {
        dateStr,
        year,
        month,
        day,
        yearMonth: `${year}-${String(month).padStart(2, '0')}`,
        timeStr,
        dateObj: new Date(year, month - 1, day, 12, 0, 0),
    };
}

export function getDaysInMonth(year: number, month1to12: number): number {
    return new Date(Date.UTC(year, month1to12, 0)).getUTCDate();
}

export function clampDayToMonth(year: number, month1to12: number, day: number): number {
    const safeDay = Math.max(1, Math.floor(Number(day) || 1));
    return Math.min(safeDay, getDaysInMonth(year, month1to12));
}

export function getSafeDueDate(year: number, month1to12: number, dueDay: number): Date {
    const clampedDay = clampDayToMonth(year, month1to12, dueDay);
    return new Date(year, month1to12 - 1, clampedDay, 12, 0, 0);
}

export function getSafeDueDateStr(year: number, month1to12: number, dueDay: number): string {
    const clampedDay = clampDayToMonth(year, month1to12, dueDay);
    return `${year}-${String(month1to12).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function parseLocalDate(ymd: string): Date {
    if (!ymd) return getNowBRT().dateObj;
    const clean = ymd.slice(0, 10);
    if (!isValidYmd(clean)) return getNowBRT().dateObj;
    const [y, m, d] = clean.split('-').map(Number);
    return new Date(y, m - 1, d, 12, 0, 0);
}

export function formatLocalDateISO(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

export function formatDateBR(ymdOrIso?: string | null): string {
    if (!ymdOrIso) return '—';
    // Pure YYYY-MM-DD ou midnight UTC date-only (ex: "2026-04-01T00:00:00+00:00"): evita shift -1 dia em BRT
    const dateOnlyMatch = ymdOrIso.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ]00:00:00(?:\.0+)?(?:Z|\+00:00)?)?$/);
    if (dateOnlyMatch) {
        return `${dateOnlyMatch[3]}/${dateOnlyMatch[2]}/${dateOnlyMatch[1]}`;
    }
    const dt = new Date(ymdOrIso);
    if (Number.isNaN(dt.getTime())) return '—';
    return new Intl.DateTimeFormat('pt-BR', {
        timeZone: BRT_TZ,
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
    }).format(dt);
}

export function formatDateTimeBR(iso?: string | null): string {
    if (!iso) return '—';
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return '—';
    return new Intl.DateTimeFormat('pt-BR', {
        timeZone: BRT_TZ,
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    }).format(dt);
}

export function formatMonthYearBR(ym: string): string {
    const [y, m] = (ym || '').slice(0, 7).split('-').map(Number);
    if (!y || !m || m < 1 || m > 12) return ym || '—';
    const dt = new Date(y, m - 1, 15, 12, 0, 0);
    const label = dt.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    return label.charAt(0).toUpperCase() + label.slice(1);
}

export function formatShortMonthBR(month1to12: number): string {
    const months = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    if (!Number.isFinite(month1to12) || month1to12 < 1) return '';
    const idx = ((Math.floor(month1to12) - 1) % 12 + 12) % 12;
    return months[idx] || '';
}

/**
 * Diferença exata em dias civis (endYmd - startYmd), imune a fuso horário e horário de verão.
 */
export function diffCalendarDays(startYmd: string, endYmd: string): number {
    const s = (startYmd || '').slice(0, 10);
    const e = (endYmd || '').slice(0, 10);
    if (!isValidYmd(s) || !isValidYmd(e)) return 0;
    const [y1, m1, d1] = s.split('-').map(Number);
    const [y2, m2, d2] = e.split('-').map(Number);
    const utc1 = Date.UTC(y1, m1 - 1, d1);
    const utc2 = Date.UTC(y2, m2 - 1, d2);
    return Math.round((utc2 - utc1) / 86400000);
}

export function addDaysYmd(ymd: string, days: number): string {
    const clean = (ymd || '').slice(0, 10);
    if (!isValidYmd(clean)) return getTodayBRT();
    const [y, m, d] = clean.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + Math.trunc(days || 0)));
    return dt.toISOString().slice(0, 10);
}

export function addMonthsYm(ym: string, deltaMonths: number): string {
    const [y, m] = (ym || '').slice(0, 7).split('-').map(Number);
    if (!y || !m) return getNowBRT().yearMonth;
    const total = y * 12 + (m - 1) + Math.trunc(deltaMonths || 0);
    const newYear = Math.floor(total / 12);
    const newMonth = ((total % 12) + 12) % 12 + 1;
    return `${newYear}-${String(newMonth).padStart(2, '0')}`;
}

/**
 * Converte string YYYY-MM-DD ou ISO para YYYY-MM em BRT de forma segura (retorna null se inválida).
 */
export function toBRTYearMonth(isoOrYmd?: string | null): string | null {
    if (!isoOrYmd) return null;
    const dateOnlyMatch = isoOrYmd.match(/^(\d{4}-\d{2})-\d{2}(?:[T ]00:00:00(?:\.0+)?(?:Z|\+00:00)?)?$/);
    if (dateOnlyMatch) return dateOnlyMatch[1];
    const dt = new Date(isoOrYmd);
    if (Number.isNaN(dt.getTime())) return null;
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: BRT_TZ,
        year: 'numeric',
        month: '2-digit',
    }).format(dt);
}

/**
 * Limites ISO com offset -03:00 para consultas em colunas TIMESTAMPTZ.
 */
export function getBRTMonthBoundsISO(ym: string): { startIso: string; endIso: string; startDate: string; endDate: string } {
    const [y, m] = ym.slice(0, 7).split('-').map(Number);
    const lastDay = getDaysInMonth(y, m);
    const startDate = `${y}-${String(m).padStart(2, '0')}-01`;
    const endDate = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    return {
        startDate,
        endDate,
        startIso: `${startDate}T00:00:00.000-03:00`,
        endIso: `${endDate}T23:59:59.999-03:00`,
    };
}
