import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireAuthenticatedUser } from '@/lib/apiAuth';
import { buildUserScopeOr } from '@/services/capitalService';
import { IndexerEngine } from '@/engine/indexerEngine';
import { addDaysYmd, getTodayBRT, isValidYmd } from '@/utils/dateBrt';

/**
 * Sincroniza a série histórica oficial do CDI (BCB SGS 12) na tabela daily_rates
 * desde o aporte mais antigo do usuário (ou janela solicitada) até hoje.
 */
export async function POST(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const body = await request.json().catch(() => ({}));
        const todayStr = getTodayBRT();

        let startDate = isValidYmd(body.start_date) ? body.start_date : null;

        if (!startDate) {
            const { data: oldestLot } = await supabaseAdmin
                .from('investment_lots')
                .select('deposit_date')
                .or(buildUserScopeOr(auth.user.id))
                .order('deposit_date', { ascending: true })
                .limit(1)
                .maybeSingle();

            startDate = oldestLot?.deposit_date
                ? String(oldestLot.deposit_date).slice(0, 10)
                : addDaysYmd(todayStr, -180);
        }

        // BCB SGS 12 aceita janelas longas; limitamos a no máximo 5 anos para resposta rápida
        const fiveYearsAgo = addDaysYmd(todayStr, -1825);
        if (startDate < fiveYearsAgo) startDate = fiveYearsAgo;
        if (startDate > todayStr) startDate = todayStr;

        const series = await IndexerEngine.fetchHistoricalCdiSeriesFromBCB(startDate, todayStr);
        if (series.length === 0) {
            return NextResponse.json(
                { error: 'O Banco Central não retornou taxas para o período solicitado.' },
                { status: 502 }
            );
        }

        const payload = series.map((r) => ({
            reference_date: r.reference_date,
            indexer_code: 'CDI',
            annual_rate: r.annual_rate,
            daily_factor: r.daily_factor,
        }));

        const { error: upsertErr } = await supabaseAdmin
            .from('daily_rates')
            .upsert(payload, { onConflict: 'reference_date,indexer_code' });

        if (upsertErr) throw upsertErr;

        return NextResponse.json({
            success: true,
            synced_days: payload.length,
            from: payload[0].reference_date,
            to: payload[payload.length - 1].reference_date,
            latest_rate: payload[payload.length - 1].annual_rate,
        });
    } catch (err) {
        console.error('Error in POST /api/capital/backfill-cdi:', err);
        return NextResponse.json(
            { error: 'Falha ao sincronizar série histórica do CDI no Banco Central.' },
            { status: 500 }
        );
    }
}
