import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireAuthenticatedUser } from '@/lib/apiAuth';
import { buildUserScopeOr, evaluateCapitalPortfolio } from '@/services/capitalService';
import { RoundingEngine } from '@/engine/roundingEngine';
import { getTodayBRT } from '@/utils/dateBrt';

export async function GET(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const { data: userLots } = await supabaseAdmin
            .from('investment_lots')
            .select('id, product_rule_version_id, deposit_date')
            .or(buildUserScopeOr(auth.user.id));

        const lotIds = (userLots || []).map((l) => l.id);
        if (lotIds.length === 0) {
            return NextResponse.json({ withdrawals: [] });
        }

        const [withdrawalsRes, versionsRes, productsRes, banksRes] = await Promise.all([
            supabaseAdmin
                .from('withdrawals')
                .select('*')
                .in('lot_id', lotIds)
                .order('withdrawal_date', { ascending: false })
                .limit(100),
            supabaseAdmin.from('product_rule_versions').select('id, product_id'),
            supabaseAdmin.from('products').select('id, bank_id, name'),
            supabaseAdmin.from('banks').select('id, name, brand_color'),
        ]);

        if (withdrawalsRes.error) throw withdrawalsRes.error;

        const lotMap = new Map((userLots || []).map((l) => [l.id, l]));
        const versionMap = new Map((versionsRes.data || []).map((v) => [v.id, v]));
        const productMap = new Map((productsRes.data || []).map((p) => [p.id, p]));
        const bankMap = new Map((banksRes.data || []).map((b) => [b.id, b]));

        const enriched = (withdrawalsRes.data || []).map((w) => {
            const lot = lotMap.get(w.lot_id);
            const ver = lot ? versionMap.get(lot.product_rule_version_id) : null;
            const prod = ver ? productMap.get(ver.product_id) : null;
            const bank = prod ? bankMap.get(prod.bank_id) : null;
            return {
                ...w,
                bank_name: bank?.name || 'Instituição',
                bank_color: bank?.brand_color || '#6366F1',
                product_name: prod?.name || 'Renda Fixa',
                deposit_date: lot?.deposit_date || null,
            };
        });

        return NextResponse.json({ withdrawals: enriched });
    } catch (err) {
        console.error('Error in GET /api/capital/withdrawals:', err);
        return NextResponse.json({ error: 'Falha ao carregar histórico de resgates.' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const body = await request.json();
        const bankId = String(body.bank_id || '').trim();
        const amountRequested = RoundingEngine.round(Number(body.amount), 2);
        const withdrawalDate = String(body.withdrawal_date || getTodayBRT()).slice(0, 10);
        const previewOnly = Boolean(body.preview);

        if (!bankId) {
            return NextResponse.json({ error: 'Selecione a instituição para resgate.' }, { status: 400 });
        }
        if (!Number.isFinite(amountRequested) || amountRequested <= 0) {
            return NextResponse.json({ error: 'Valor de resgate deve ser maior que zero.' }, { status: 400 });
        }

        const ctx = await evaluateCapitalPortfolio({
            userId: auth.user.id,
            targetDate: withdrawalDate,
        });

        // Lotes ativos do banco ordenados por FIFO (mais antigo primeiro)
        const bankLots = ctx.summary.lots
            .filter((l) => l.bank_id === bankId && l.net_balance > 0)
            .sort((a, b) => a.deposit_date.localeCompare(b.deposit_date));

        const totalAvailableNet = RoundingEngine.round(
            bankLots.reduce((acc, l) => acc + l.net_balance, 0),
            2
        );

        if (amountRequested > totalAvailableNet + 0.01) {
            return NextResponse.json(
                {
                    error: `Saldo líquido disponível insuficiente (disponível: R$ ${totalAvailableNet.toFixed(2).replace('.', ',')}).`,
                },
                { status: 400 }
            );
        }

        let remainingToWithdraw = Math.min(amountRequested, totalAvailableNet);
        const plan: Array<{
            lot_id: string;
            product_name: string;
            deposit_date: string;
            calendar_days: number;
            amount_requested: number;
            principal_withdrawn: number;
            gross_yield_realized: number;
            iof_paid: number;
            ir_paid: number;
            net_received: number;
            new_balance: number;
            new_status: 'PARTIAL_WITHDRAWN' | 'CLOSED';
        }> = [];

        for (const lot of bankLots) {
            if (remainingToWithdraw < 0.01) break;

            const takeNet = Math.min(remainingToWithdraw, lot.net_balance);
            const ratio = lot.net_balance > 0 ? Math.min(1, takeNet / lot.net_balance) : 0;
            const isFullLot = ratio >= 0.9999 || lot.net_balance - takeNet < 0.01;

            const principalWithdrawn = isFullLot
                ? lot.effective_principal
                : RoundingEngine.round(lot.effective_principal * ratio, 2);
            const grossYieldRealized = isFullLot
                ? lot.total_gross_yield
                : RoundingEngine.round(lot.total_gross_yield * ratio, 2);
            const iofPaid = isFullLot ? lot.iof_amount : RoundingEngine.round(lot.iof_amount * ratio, 2);
            const irPaid = isFullLot ? lot.ir_amount : RoundingEngine.round(lot.ir_amount * ratio, 2);
            const netReceived = isFullLot ? lot.net_balance : RoundingEngine.round(takeNet, 2);

            const newBalance = isFullLot
                ? 0
                : Math.max(0, RoundingEngine.round(lot.effective_principal - principalWithdrawn, 2));

            plan.push({
                lot_id: lot.lot_id,
                product_name: lot.product_name,
                deposit_date: lot.deposit_date,
                calendar_days: lot.calendar_days,
                amount_requested: netReceived,
                principal_withdrawn: principalWithdrawn,
                gross_yield_realized: grossYieldRealized,
                iof_paid: iofPaid,
                ir_paid: irPaid,
                net_received: netReceived,
                new_balance: newBalance,
                new_status: newBalance < 0.01 ? 'CLOSED' : 'PARTIAL_WITHDRAWN',
            });

            remainingToWithdraw = RoundingEngine.round(remainingToWithdraw - netReceived, 2);
        }

        const totals = {
            amount_requested: amountRequested,
            total_principal_withdrawn: RoundingEngine.round(plan.reduce((a, p) => a + p.principal_withdrawn, 0), 2),
            total_gross_yield: RoundingEngine.round(plan.reduce((a, p) => a + p.gross_yield_realized, 0), 2),
            total_iof_paid: RoundingEngine.round(plan.reduce((a, p) => a + p.iof_paid, 0), 2),
            total_ir_paid: RoundingEngine.round(plan.reduce((a, p) => a + p.ir_paid, 0), 2),
            total_net_received: RoundingEngine.round(plan.reduce((a, p) => a + p.net_received, 0), 2),
            lots_affected: plan.length,
        };

        if (previewOnly) {
            return NextResponse.json({ preview: true, totals, breakdown: plan });
        }

        // Efetivar inserts + updates de forma sequencial controlada com rollback simples em caso de erro
        const insertedIds: string[] = [];
        try {
            for (const item of plan) {
                const { data: wRow, error: wErr } = await supabaseAdmin
                    .from('withdrawals')
                    .insert({
                        lot_id: item.lot_id,
                        withdrawal_date: withdrawalDate,
                        amount_requested: item.amount_requested,
                        principal_withdrawn: item.principal_withdrawn,
                        gross_yield_realized: item.gross_yield_realized,
                        iof_paid: item.iof_paid,
                        ir_paid: item.ir_paid,
                        net_received: item.net_received,
                    })
                    .select('id')
                    .single();

                if (wErr) throw wErr;
                if (wRow?.id) insertedIds.push(wRow.id);

                const { error: uErr } = await supabaseAdmin
                    .from('investment_lots')
                    .update({
                        current_balance: item.new_balance,
                        status: item.new_status,
                    })
                    .eq('id', item.lot_id);

                if (uErr) throw uErr;
            }
        } catch (execErr) {
            // Rollback dos registros recém-inseridos
            if (insertedIds.length > 0) {
                await supabaseAdmin.from('withdrawals').delete().in('id', insertedIds);
            }
            throw execErr;
        }

        return NextResponse.json({
            success: true,
            totals,
            breakdown: plan,
        });
    } catch (err) {
        console.error('Error in POST /api/capital/withdrawals:', err);
        return NextResponse.json({ error: 'Falha ao processar resgate.' }, { status: 500 });
    }
}
