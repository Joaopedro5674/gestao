/**
 * Calendário Financeiro Brasileiro (ANBIMA / B3 / FEBRABAN) com cálculo dinâmico de feriados para qualquer ano.
 */
export class CalendarEngine {
    private customHolidays: Set<string>;
    private computedYearCache: Map<number, Set<string>> = new Map();
    private bizDaysRangeCache: Map<string, string[]> = new Map();

    constructor(holidaysList: string[] = []) {
        this.customHolidays = new Set(holidaysList.map((d) => String(d).slice(0, 10)));
    }

    private static getEasterDateUTC(year: number): Date {
        const a = year % 19;
        const b = Math.floor(year / 100);
        const c = year % 100;
        const d = Math.floor(b / 4);
        const e = b % 4;
        const f = Math.floor((b + 8) / 25);
        const g = Math.floor((b - f + 1) / 3);
        const h = (19 * a + b - d - g + 15) % 30;
        const i = Math.floor(c / 4);
        const k = c % 4;
        const l = (32 + 2 * e + 2 * i - h - k) % 7;
        const m = Math.floor((a + 11 * h + 22 * l) / 451);
        const month = Math.floor((h + l - 7 * m + 114) / 31);
        const day = ((h + l - 7 * m + 114) % 31) + 1;
        return new Date(Date.UTC(year, month - 1, day));
    }

    private static addDaysUTC(date: Date, days: number): string {
        const d = new Date(date.getTime() + days * 86400000);
        return d.toISOString().slice(0, 10);
    }

    private getYearHolidays(year: number): Set<string> {
        const cached = this.computedYearCache.get(year);
        if (cached) return cached;

        const easter = CalendarEngine.getEasterDateUTC(year);
        const set = new Set<string>([
            `${year}-01-01`, // Confraternização Universal
            CalendarEngine.addDaysUTC(easter, -48), // Carnaval (Segunda)
            CalendarEngine.addDaysUTC(easter, -47), // Carnaval (Terça)
            CalendarEngine.addDaysUTC(easter, -2),  // Sexta-Feira Santa
            `${year}-04-21`, // Tiradentes
            `${year}-05-01`, // Dia do Trabalho
            CalendarEngine.addDaysUTC(easter, 60),  // Corpus Christi
            `${year}-09-07`, // Independência do Brasil
            `${year}-10-12`, // Nossa Senhora Aparecida
            `${year}-11-02`, // Finados
            `${year}-11-15`, // Proclamação da República
            `${year}-12-25`, // Natal
            // Nota: 31/12 NÃO é feriado CDI — BCB SGS 12 apura Taxa DI normalmente em 31/12
            // (comprovado em 31/12/2024 = 0,045513% e 31/12/2025 = 0,055131%; Res. CMN 4.880/2020
            // suspende apenas atendimento presencial nas agências, não o CDI over interbancário).
        ]);

        if (year >= 2024) {
            set.add(`${year}-11-20`); // Dia da Consciência Negra (Lei 14.759/2023)
        }

        this.computedYearCache.set(year, set);
        return set;
    }

    public isHoliday(dateStr: string): boolean {
        const clean = String(dateStr).slice(0, 10);
        if (this.customHolidays.has(clean)) return true;
        const year = Number(clean.slice(0, 4));
        if (!year) return false;
        return this.getYearHolidays(year).has(clean);
    }

    public isWeekend(dateStr: string): boolean {
        const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
        const dayOfWeek = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
        return dayOfWeek === 0 || dayOfWeek === 6;
    }

    public isBusinessDay(dateStr: string): boolean {
        return !this.isWeekend(dateStr) && !this.isHoliday(dateStr);
    }

    public getCalendarDays(startDateStr: string, endDateStr: string): number {
        const [y1, m1, d1] = String(startDateStr).slice(0, 10).split('-').map(Number);
        const [y2, m2, d2] = String(endDateStr).slice(0, 10).split('-').map(Number);
        const utc1 = Date.UTC(y1, m1 - 1, d1);
        const utc2 = Date.UTC(y2, m2 - 1, d2);
        return Math.max(0, Math.round((utc2 - utc1) / 86400000));
    }

    /**
     * Lista todos os dias úteis no intervalo [startDate, endDate) — padrão B3 / CETIP / Nubank / CDB diário.
     * O aporte no dia útil D rende o CDI overnight de D (creditado na manhã do próximo dia útil),
     * enquanto o dia atual (endDate) ainda está em andamento e só credita na manhã seguinte.
     */
    public getBusinessDaysList(startDateStr: string, endDateStr: string): string[] {
        const s = String(startDateStr).slice(0, 10);
        const e = String(endDateStr).slice(0, 10);
        if (e <= s) return [];

        const cacheKey = `${s}|${e}`;
        const cached = this.bizDaysRangeCache.get(cacheKey);
        if (cached) return cached;

        const [y1, m1, d1] = s.split('-').map(Number);
        const [y2, m2, d2] = e.split('-').map(Number);
        let cur = Date.UTC(y1, m1 - 1, d1);
        const end = Date.UTC(y2, m2 - 1, d2);

        const list: string[] = [];
        while (cur < end) {
            // Dia da semana direto pelo timestamp UTC (1970-01-01 = quinta = 4)
            const dow = ((Math.floor(cur / 86400000) + 4) % 7 + 7) % 7;
            if (dow !== 0 && dow !== 6) {
                const iso = new Date(cur).toISOString().slice(0, 10);
                if (!this.isHoliday(iso)) {
                    list.push(iso);
                }
            }
            cur += 86400000;
        }
        this.bizDaysRangeCache.set(cacheKey, list);
        return list;
    }

    public getCalendarDaysList(startDateStr: string, endDateStr: string): string[] {
        const s = String(startDateStr).slice(0, 10);
        const e = String(endDateStr).slice(0, 10);
        if (e <= s) return [];
        const [y1, m1, d1] = s.split('-').map(Number);
        const [y2, m2, d2] = e.split('-').map(Number);
        let cur = Date.UTC(y1, m1 - 1, d1);
        const end = Date.UTC(y2, m2 - 1, d2);
        const list: string[] = [];
        while (cur < end) {
            list.push(new Date(cur).toISOString().slice(0, 10));
            cur += 86400000;
        }
        return list;
    }

    public getBusinessDays(startDateStr: string, endDateStr: string): number {
        return this.getBusinessDaysList(startDateStr, endDateStr).length;
    }

    public getPreviousBusinessDay(dateStr: string): string {
        const clean = String(dateStr).slice(0, 10);
        const [y, m, d] = clean.split('-').map(Number);
        let cur = Date.UTC(y, m - 1, d) - 86400000;
        for (let i = 0; i < 15; i++) {
            const iso = new Date(cur).toISOString().slice(0, 10);
            if (this.isBusinessDay(iso)) return iso;
            cur -= 86400000;
        }
        return clean;
    }
}
