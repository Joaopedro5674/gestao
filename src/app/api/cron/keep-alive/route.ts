import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireCronOrUserAuth } from '@/lib/apiAuth';
import { evaluateCapitalPortfolio, resolveCurrentCdi, rolloverMaturedLot } from '@/services/capitalService';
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
    let lotsRolledOver = 0;

    try {
        // 1. Heartbeat no banco
        const { error: pingErr } = await supabaseAdmin.from('imoveis').select('id').limit(1);
        if (pingErr) throw pingErr;

        // 2. Sincronizar CDI oficial do BCB (1 única chamada compartilhada com evaluateCapitalPortfolio!)
        const cdiInfo = await resolveCurrentCdi(true);
        cdiRateUsed = cdiInfo.rate;

        if (cdiInfo.source === 'BCB_SGS_12') {
            // Usa o dailyFactor exato publicado pelo BCB SGS 12 (evita deriva de arredondamento da taxa anualizada)
            const dailyFactor =
                cdiInfo.dailyFactor && cdiInfo.dailyFactor > 1
                    ? cdiInfo.dailyFactor
                    : IndexerEngine.calculateDailyFactor(cdiInfo.rate, 100, 'BUSINESS_252');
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

        // 4. Reaplicação automática de lotes RDB/CDB que atingiram a data de vencimento (espelha Nubank)
        const scopedUserId = auth.authorizedBy === 'user' ? (auth.userId || null) : null;
        let ctx = await evaluateCapitalPortfolio({
            userId: scopedUserId,
            targetDate: todayStr,
            preloadedCdi: cdiInfo,
        });

        for (let pass = 0; pass < 3; pass++) {
            const maturedLots = ctx.summary.lots.filter(
                (l) => l.maturity_date && l.maturity_date <= todayStr
            );
            if (maturedLots.length === 0) break;

            let rolledThisPass = 0;
            for (const lot of maturedLots) {
                try {
                    await rolloverMaturedLot({
                        lotId: lot.lot_id,
                        userId: scopedUserId,
                        rolloverDate: lot.maturity_date,
                        preloadedCdi: cdiInfo,
                        auto: true,
                    });
                    lotsRolledOver += 1;
                    rolledThisPass += 1;
                } catch (rollErr) {
                    console.warn(`Auto-rollover warning for lot ${lot.lot_id}:`, rollErr);
                }
            }
            if (rolledThisPass === 0) break;

            ctx = await evaluateCapitalPortfolio({
                userId: scopedUserId,
                targetDate: todayStr,
                preloadedCdi: cdiInfo,
            });
        }

        // 5. Gravar snapshots diários de Capital em batch upsert (reutilizando cdiInfo, sem dupla chamada BCB)
        const scopedLotIds = ctx.rawLots.map((l) => l.id);
        // Higieniza snapshots corrompidos legados com saldo negativo (respeitando escopo do usuário quando aplicável)
        if (!scopedUserId) {
            await supabaseAdmin
                .from('daily_snapshots')
                .delete()
                .or('net_balance.lt.0,gross_balance.lt.0');
        } else if (scopedLotIds.length > 0) {
            await supabaseAdmin
                .from('daily_snapshots')
                .delete()
                .in('lot_id', scopedLotIds)
                .or('net_balance.lt.0,gross_balance.lt.0');
        }

        if (ctx.summary.lots.length > 0) {
            const activeLotIdsToday = new Set(ctx.summary.lots.map((l) => l.lot_id));
            const scopedLotSet = new Set(scopedLotIds);
            // Remove eventuais snapshots de hoje pertencentes a lotes encerrados/removidos no mesmo dia (escopo seguro)
            const { data: existingTodaySnaps } = await supabaseAdmin
                .from('daily_snapshots')
                .select('id, lot_id')
                .eq('snapshot_date', todayStr);
            const staleTodayIds = (existingTodaySnaps || [])
                .filter((s) => (!scopedUserId || scopedLotSet.has(s.lot_id)) && !activeLotIdsToday.has(s.lot_id))
                .map((s) => s.id);
            if (staleTodayIds.length > 0) {
                await supabaseAdmin.from('daily_snapshots').delete().in('id', staleTodayIds);
            }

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
            message: `CDI ${cdiRateUsed}% | ${snapshotsUpserted} snapshots | ${rentalsGenerated} mensalidades${lotsRolledOver > 0 ? ` | ${lotsRolledOver} RDB(s) reaplicado(s)` : ''}`,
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
            lots_rolled_over: lotsRolledOver,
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
