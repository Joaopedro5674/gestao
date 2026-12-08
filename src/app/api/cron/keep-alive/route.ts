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

        // 2. Sincronizar CDI oficial do BCB (1 única chamada compartilhada com evaluateCapitalPortfolio!)
        const cdiInfo = await resolveCurrentCdi(true);
        cdiRateUsed = cdiInfo.rate;

        if (cdiInfo.source === 'BCB_SGS_12') {
            const dailyFactor = IndexerEngine.calculateDailyFactor(cdiInfo.rate, 100, 'BUSINESS_252');
            const { error: rateErr } = await supabaseAdmin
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
            if (rateErr) console.warn('daily_rates upsert warning:', rateErr.message);
        }

        // 3. Garantir mensalidades do mês atual em imoveis_pagamentos (respeita userId quando disparado por usuário + data_inicio_contrato)
        let propsQuery = supabaseAdmin
            .from('imoveis')
            .select('id, user_id, data_inicio_contrato')
            .eq('ativo', true);

        if (auth.authorizedBy === 'user' && auth.userId) {
            propsQuery = propsQuery.eq('user_id', auth.userId);
        }

        const { data: activeProperties } = await propsQuery;

        if (activeProperties && activeProperties.length > 0) {
            const eligibleProps = activeProperties.filter((p) => {
                if (!p.user_id) return false;
                if (p.data_inicio_contrato && String(p.data_inicio_contrato).slice(0, 7) > currentYm) return false;
                return true;
            });

            if (eligibleProps.length > 0) {
                const propIds = eligibleProps.map((p) => p.id);
                const { data: existingPayments } = await supabaseAdmin
                    .from('imoveis_pagamentos')
                    .select('imovel_id')
                    .in('imovel_id', propIds)
                    .eq('mes_referencia', currentYm);

                const existingSet = new Set((existingPayments || []).map((p) => p.imovel_id));
                const toInsert = eligibleProps
                    .filter((p) => !existingSet.has(p.id))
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
                        .upsert(toInsert, { onConflict: 'imovel_id,mes_referencia', ignoreDuplicates: true });
                    if (!rentInsErr) rentalsGenerated = toInsert.length;
                }
            }
        }

        // 4. Gravar snapshots diários de Capital em batch upsert (reutilizando cdiInfo, sem dupla chamada BCB)
        const ctx = await evaluateCapitalPortfolio({
            userId: auth.authorizedBy === 'user' ? (auth.userId || null) : null,
            targetDate: todayStr,
            preloadedCdi: cdiInfo,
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

            if (snapErr) {
                console.warn('daily_snapshots upsert warning:', snapErr.message);
            } else {
                snapshotsUpserted = snapshotRows.length;
            }
        }

        // 5. Registrar cron_log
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
            status: 'ok',
            timestamp: new Date().toISOString(),
            date_brt: todayStr,
            trigger: triggerType,
            authorized_by: auth.authorizedBy,
            cdi_rate: cdiRateUsed,
            cdi_source: cdiInfo.source,
            snapshots_upserted: snapshotsUpserted,
            rentals_generated: rentalsGenerated,
        });
    } catch (err) {
        console.error('Error in GET /api/cron/keep-alive:', err);
        await supabaseAdmin
            .from('cron_logs')
            .insert({
                executed_at: new Date().toISOString(),
                status: 'error',
                source: triggerType,
            })
            .then(() => undefined, () => undefined);

        return NextResponse.json(
            { status: 'error', error: 'Falha na rotina de manutenção diária.' },
            { status: 500 }
        );
    }
}
