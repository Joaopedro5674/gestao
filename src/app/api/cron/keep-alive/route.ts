import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireCronOrUserAuth } from '@/lib/apiAuth';
import { evaluateCapitalPortfolio, resolveCurrentCdi } from '@/services/capitalService';
import { IndexerEngine } from '@/engine/indexerEngine';
import { getNowBRT } from '@/utils/dateBrt';

export async function GET(request: Request) {
    const auth = await requireCronOrUserAuth(request);
    if (auth.errorResponse) return auth.errorResponse;

    const { searchParams } = new URL(request.url);
    const triggerType = searchParams.get('type') || 'anti_hibernation';
    const now = getNowBRT();
    const todayStr = now.dateStr;
    const currentYm = now.yearMonth;

    let cdiRateUsed = 14.15;
    let snapshotsUpserted = 0;
    let rentalsGenerated = 0;

    try {
        // 1. Heartbeat no banco
        const { error: pingErr } = await supabaseAdmin.from('imoveis').select('id').limit(1);
        if (pingErr) throw pingErr;

        // 2. Sincronizar CDI oficial do BCB na tabela daily_rates (colunas canônicas)
        const cdiInfo = await resolveCurrentCdi();
        cdiRateUsed = cdiInfo.rate;

        if (cdiInfo.source === 'BCB_SGS_12') {
            const dailyFactor = IndexerEngine.calculateDailyFactor(cdiInfo.rate, 100, 'BUSINESS_252');
            await supabaseAdmin
                .from('daily_rates')
                .upsert(
                    {
                        reference_date: cdiInfo.date,
                        indexer_code: 'CDI',
                        annual_rate: cdiInfo.rate,
                        daily_factor: Number(dailyFactor.toFixed(12)),
                    },
                    { onConflict: 'reference_date,indexer_code' }
                );
        }

        // 3. Garantir mensalidades do mês atual em imoveis_pagamentos (server-side, idempotente)
        const { data: activeProperties } = await supabaseAdmin
            .from('imoveis')
            .select('id, user_id')
            .eq('ativo', true);

        if (activeProperties && activeProperties.length > 0) {
            const { data: existingPayments } = await supabaseAdmin
                .from('imoveis_pagamentos')
                .select('imovel_id')
                .eq('mes_referencia', currentYm);

            const existingSet = new Set((existingPayments || []).map((p) => p.imovel_id));
            const toInsert = activeProperties
                .filter((p) => p.user_id && !existingSet.has(p.id))
                .map((p) => ({
                    imovel_id: p.id,
                    user_id: p.user_id,
                    mes_referencia: currentYm,
                    status: 'pendente',
                    valor: 0,
                }));

            if (toInsert.length > 0) {
                const { error: rentInsErr } = await supabaseAdmin
                    .from('imoveis_pagamentos')
                    .insert(toInsert);
                if (!rentInsErr) rentalsGenerated = toInsert.length;
            }
        }

        // 4. Gravar snapshots diários de Capital em batch upsert
        const ctx = await evaluateCapitalPortfolio({
            userId: auth.userId || null,
            targetDate: todayStr,
        });

        if (ctx.summary.lots.length > 0) {
            const snapshotRows = ctx.summary.lots.map((lot) => ({
                lot_id: lot.lot_id,
                snapshot_date: todayStr,
                gross_balance: lot.gross_balance,
                net_balance: lot.net_balance,
                gross_yield_day: lot.daily_yield_gross,
                net_yield_day: lot.daily_yield_net,
                iof_accumulated: lot.iof_amount,
                ir_accumulated: lot.ir_amount,
                calendar_days: lot.calendar_days,
                business_days: lot.business_days,
                cdi_used: cdiRateUsed,
            }));

            const { error: snapErr } = await supabaseAdmin
                .from('daily_snapshots')
                .upsert(snapshotRows, { onConflict: 'lot_id,snapshot_date' });

            if (!snapErr) snapshotsUpserted = snapshotRows.length;
        }

        // 5. Registrar cron_log (com fallback compatível caso schema antigo não tenha type/message)
        const logPayload = {
            executed_at: new Date().toISOString(),
            status: 'ok',
            source: triggerType,
            type: triggerType,
            message: `CDI ${cdiRateUsed}% | ${snapshotsUpserted} snapshots | ${rentalsGenerated} mensalidades`,
        };

        const { error: logErr } = await supabaseAdmin.from('cron_logs').insert(logPayload);
        if (logErr) {
            await supabaseAdmin.from('cron_logs').insert({
                executed_at: new Date().toISOString(),
                status: 'ok',
                source: triggerType,
            });
        }

        return NextResponse.json({
            ok: true,
            date: todayStr,
            cdi: cdiRateUsed,
            snapshots_upserted: snapshotsUpserted,
            rentals_generated: rentalsGenerated,
            trigger: triggerType,
        });
    } catch (err) {
        console.error('Error in /api/cron/keep-alive:', err);
        try {
            await supabaseAdmin.from('cron_logs').insert({
                executed_at: new Date().toISOString(),
                status: 'error',
                source: triggerType,
            });
        } catch {
            // ignore secondary log error
        }
        return NextResponse.json({ ok: false, error: 'Falha na rotina de manutenção.' }, { status: 500 });
    }
}
