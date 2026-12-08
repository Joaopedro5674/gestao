import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireAuthenticatedUser } from '@/lib/apiAuth';
import { evaluateCapitalPortfolio } from '@/services/capitalService';
import { RoundingEngine } from '@/engine/roundingEngine';
import { formatDateBR, getTodayBRT, isValidYmd } from '@/utils/dateBrt';

/**
 * Reaplicação automática de vencimento RDB/CDB em 1 clique:
 * 1. Avalia o lote na data de vencimento (ou hoje) com IR/IOF exatos do ciclo encerrado.
 * 2. Registra o resgate integral em `withdrawals` e encerra o lote antigo (`CLOSED`, `closed_at`).
 * 3. Cria o novo lote reaplicado com `initial_principal = net_balance` na mesma regra e data.
 * Rollback completo em caso de erro.
 */
export async function POST(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const body = await request.json();
        const lotId = String(body.lot_id || '').trim();
        const todayStr = getTodayBRT();

        if (!lotId) {
            return NextResponse.json({ error: 'ID do lote é obrigatório.' }, { status: 400 });
        }

        const initialCtx = await evaluateCapitalPortfolio({
            userId: auth.user.id,
            targetDate: todayStr,
        });
        const baseLot = initialCtx.summary.lots.find((l) => l.lot_id === lotId);
        const rawLot = initialCtx.rawLots.find((l) => l.id === lotId);

        if (!baseLot || !rawLot || baseLot.net_balance <= 0) {
            return NextResponse.json({ error: 'Lote ativo não encontrado.' }, { status: 404 });
        }

        // Usa a data de vencimento se já venceu e o usuário não sobrescreveu; senão hoje
        const requestedDate = body.rollover_date ? String(body.rollover_date).slice(0, 10) : null;
        const defaultDate =
            baseLot.maturity_date && baseLot.maturity_date <= todayStr ? baseLot.maturity_date : todayStr;
        const rolloverDate = requestedDate && isValidYmd(requestedDate) ? requestedDate : defaultDate;

        if (rolloverDate > todayStr) {
            return NextResponse.json({ error: 'A data de reaplicação não pode ser futura.' }, { status: 400 });
        }
        if (rolloverDate < baseLot.deposit_date) {
            return NextResponse.json({ error: 'A data de reaplicação não pode ser anterior ao aporte.' }, { status: 400 });
        }

        const evalCtx =
            rolloverDate === todayStr
                ? initialCtx
                : await evaluateCapitalPortfolio({ userId: auth.user.id, targetDate: rolloverDate });

        const evaluated = evalCtx.summary.lots.find((l) => l.lot_id === lotId);
        if (!evaluated || evaluated.net_balance <= 0) {
            return NextResponse.json({ error: 'Saldo indisponível na data de reaplicação.' }, { status: 400 });
        }

        const netReinvest = RoundingEngine.round(evaluated.net_balance, 2);

        // 1. Registra liquidação do ciclo encerrado em withdrawals
        const { data: insertedW, error: wErr } = await supabaseAdmin
            .from('withdrawals')
            .insert({
                lot_id: lotId,
                withdrawal_date: rolloverDate,
                amount_requested: netReinvest,
                principal_withdrawn: evaluated.effective_principal,
                gross_yield_realized: evaluated.total_gross_yield,
                iof_paid: evaluated.iof_amount,
                ir_paid: evaluated.ir_amount,
                net_received: netReinvest,
            })
            .select('id')
            .single();

        if (wErr || !insertedW?.id) {
            throw wErr || new Error('Falha ao registrar liquidação do lote vencido.');
        }

        // 2. Fecha lote antigo
        const { error: closeErr } = await supabaseAdmin
            .from('investment_lots')
            .update({
                current_balance: 0,
                status: 'CLOSED',
                closed_at: rolloverDate,
            })
            .eq('id', lotId);

        if (closeErr) {
            await supabaseAdmin.from('withdrawals').delete().eq('id', insertedW.id);
            throw closeErr;
        }

        // 3. Cria novo lote reaplicado com o saldo líquido (recomeça novo ciclo RDB)
        const { data: newLot, error: newLotErr } = await supabaseAdmin
            .from('investment_lots')
            .insert({
                user_id: auth.user.id,
                product_rule_version_id: rawLot.product_rule_version_id,
                deposit_date: rolloverDate,
                initial_principal: netReinvest,
                current_balance: netReinvest,
                status: 'ACTIVE',
                notes: `Reaplicação de vencimento (lote anterior de ${formatDateBR(baseLot.deposit_date)} · IR pago R$ ${evaluated.ir_amount.toFixed(2).replace('.', ',')})`,
            })
            .select()
            .single();

        if (newLotErr || !newLot) {
            // Rollback completo
            await supabaseAdmin
                .from('investment_lots')
                .update({
                    current_balance: rawLot.current_balance,
                    status: rawLot.status,
                    closed_at: rawLot.closed_at ?? null,
                })
                .eq('id', lotId);
            await supabaseAdmin.from('withdrawals').delete().eq('id', insertedW.id);
            throw newLotErr || new Error('Falha ao criar novo lote reaplicado.');
        }

        return NextResponse.json({
            success: true,
            closed_lot_id: lotId,
            new_lot: newLot,
            rollover_date: rolloverDate,
            ir_paid: evaluated.ir_amount,
            iof_paid: evaluated.iof_amount,
            reinvested_net: netReinvest,
        });
    } catch (err) {
        console.error('Error in POST /api/capital/lots/rollover:', err);
        return NextResponse.json({ error: 'Falha ao reaplicar lote vencido.' }, { status: 500 });
    }
}
