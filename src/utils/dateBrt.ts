/**
 * Utilitários centrais de data no fuso oficial do Brasil (America/Sao_Paulo).
 * Evita bugs de UTC após 21h BRT e overflow de dias em meses curtos (ex: 31/02 -> 03/03).
 */

const BRT_TZ = 'America/Sao_Paulo';

export interface NowBRT {
    dateStr: string;      // YYYY-MM-DD
    year: number;
    month: number;        // 1..12
    day: number;          // 1..31
    yearMonth: string;    // YYYY-MM
    timeStr: string;      // HH:mm
    dateObj: Date;        // Local noon date object for safe formatting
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
        hour12: false,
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
    return new Date(year, month1to12, 0).getDate();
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
    const [y, m, d] = clean.split('-').map(Number);
    if (!y || !m || !d) return getNowBRT().dateObj;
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
    // Pure YYYY-MM-DD: format directly without timezone conversion
    if (/^\d{4}-\d{2}-\d{2}$/.test(ymdOrIso)) {
        const [y, m, d] = ymdOrIso.split('-');
        return `${d}/${m}/${y}`;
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
    }).format(dt);
}

export function formatMonthYearBR(ym: string): string {
    const [y, m] = ym.slice(0, 7).split('-').map(Number);
    if (!y || !m) return ym;
    const dt = new Date(y, m - 1, 15, 12, 0, 0);
    const label = dt.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    return label.charAt(0).toUpperCase() + label.slice(1);
}

export function formatShortMonthBR(month1to12: number): string {
    const months = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    return months[(month1to12 - 1) % 12] || '';
}

/**
 * Diferença exata em dias civis (endYmd - startYmd), imune a fuso horário e horário de verão.
 */
export function diffCalendarDays(startYmd: string, endYmd: string): number {
    const [y1, m1, d1] = startYmd.slice(0, 10).split('-').map(Number);
    const [y2, m2, d2] = endYmd.slice(0, 10).split('-').map(Number);
    if (!y1 || !m1 || !d1 || !y2 || !m2 || !d2) return 0;
    const utc1 = Date.UTC(y1, m1 - 1, d1);
    const utc2 = Date.UTC(y2, m2 - 1, d2);
    return Math.round((utc2 - utc1) / 86400000);
}

export function addDaysYmd(ymd: string, days: number): string {
    const [y, m, d] = ymd.slice(0, 10).split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + days));
    return dt.toISOString().slice(0, 10);
}

export function addMonthsYm(ym: string, deltaMonths: number): string {
    const [y, m] = ym.slice(0, 7).split('-').map(Number);
    const total = y * 12 + (m - 1) + deltaMonths;
    const newYear = Math.floor(total / 12);
    const newMonth = (total % 12) + 1;
    return `${newYear}-${String(newMonth).padStart(2, '0')}`;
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
