import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireAuthenticatedUser } from '@/lib/apiAuth';
import { buildUserScopeOr, evaluateCapitalPortfolio, sortLotsForWithdrawal } from '@/services/capitalService';
import { RoundingEngine } from '@/engine/roundingEngine';
import { getTodayBRT, isValidYmd } from '@/utils/dateBrt';
import type { CapitalLotSummary } from '@/types';

interface PlanItem {
    lot_id: string;
    product_name: string;
    deposit_date: string;
    calendar_days: number;
    tax_regime: string;
    iof_rate_pct: number;
    ir_rate_pct: number;
    amount_requested: number;
    principal_withdrawn: number;
    gross_yield_realized: number;
    iof_paid: number;
    ir_paid: number;
    net_received: number;
    new_balance_at_date: number;
    days_until_iof_free: number;
    days_until_next_ir_drop?: number | null;
}

function buildWithdrawalPlan(
    lots: CapitalLotSummary[],
    amountRequested: number,
    strategy: 'FIFO' | 'MIN_TAX'
) {
    const ordered = sortLotsForWithdrawal(lots, strategy);
    const totalAvailableNet = RoundingEngine.round(
        ordered.reduce((acc, l) => acc + l.net_balance, 0),
        2
    );

    let remainingToWithdraw = Math.min(amountRequested, totalAvailableNet);
    const plan: PlanItem[] = [];

    for (const lot of ordered) {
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
        const netReceived = isFullLot
            ? lot.net_balance
            : RoundingEngine.round(Math.max(0, principalWithdrawn + grossYieldRealized - iofPaid - irPaid), 2);

        const newBalanceAtDate = isFullLot
            ? 0
            : Math.max(0, RoundingEngine.round(lot.effective_principal - principalWithdrawn, 2));

        plan.push({
            lot_id: lot.lot_id,
            product_name: lot.product_name,
            deposit_date: lot.deposit_date,
            calendar_days: lot.calendar_days,
            tax_regime: lot.tax_regime,
            iof_rate_pct: lot.iof_rate_pct,
            ir_rate_pct: lot.ir_rate_pct,
            amount_requested: netReceived,
            principal_withdrawn: principalWithdrawn,
            gross_yield_realized: grossYieldRealized,
            iof_paid: iofPaid,
            ir_paid: irPaid,
            net_received: netReceived,
            new_balance_at_date: newBalanceAtDate,
            days_until_iof_free: lot.days_until_iof_free,
            days_until_next_ir_drop: lot.days_until_next_ir_drop,
        });

        remainingToWithdraw = RoundingEngine.round(remainingToWithdraw - takeNet, 2);
    }

    const totalIof = RoundingEngine.round(plan.reduce((a, p) => a + p.iof_paid, 0), 2);
    const totalIr = RoundingEngine.round(plan.reduce((a, p) => a + p.ir_paid, 0), 2);

    return {
        plan,
        totalAvailableNet,
        totals: {
            strategy,
            amount_requested: amountRequested,
            total_principal_withdrawn: RoundingEngine.round(plan.reduce((a, p) => a + p.principal_withdrawn, 0), 2),
            total_gross_yield: RoundingEngine.round(plan.reduce((a, p) => a + p.gross_yield_realized, 0), 2),
            total_iof_paid: totalIof,
            total_ir_paid: totalIr,
            total_taxes_paid: RoundingEngine.round(totalIof + totalIr, 2),
            total_net_received: RoundingEngine.round(plan.reduce((a, p) => a + p.net_received, 0), 2),
            lots_affected: plan.length,
        },
    };
}

export async function GET(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const { searchParams } = new URL(request.url);
        const includeArchived = searchParams.get('include_archived') === '1';

        const { data: userLots, error: lotsErr } = await supabaseAdmin
            .from('investment_lots')
            .select('id, product_rule_version_id, deposit_date')
            .or(buildUserScopeOr(auth.user.id));

        if (lotsErr) throw lotsErr;

        const lotIds = (userLots || []).map((l) => l.id);
        if (lotIds.length === 0) {
            return NextResponse.json({ withdrawals: [] }, { headers: { 'Cache-Control': 'no-store' } });
        }

        const [withdrawalsRes, versionsRes, productsRes, banksRes] = await Promise.all([
            supabaseAdmin
                .from('withdrawals')
                .select('*')
                .in('lot_id', lotIds)
                .order('withdrawal_date', { ascending: false })
                .limit(200),
            supabaseAdmin.from('product_rule_versions').select('id, product_id'),
            supabaseAdmin.from('products').select('id, bank_id, name'),
            supabaseAdmin.from('banks').select('id, name, brand_color, active'),
        ]);

        if (withdrawalsRes.error) throw withdrawalsRes.error;

        const lotMap = new Map((userLots || []).map((l) => [l.id, l]));
        const versionMap = new Map((versionsRes.data || []).map((v) => [v.id, v]));
        const productMap = new Map((productsRes.data || []).map((p) => [p.id, p]));
        const bankMap = new Map((banksRes.data || []).map((b) => [b.id, b]));

        const enriched = (withdrawalsRes.data || [])
            .map((w) => {
                const lot = lotMap.get(w.lot_id);
                const ver = lot ? versionMap.get(lot.product_rule_version_id) : null;
                const prod = ver ? productMap.get(ver.product_id) : null;
                const bank = prod ? bankMap.get(prod.bank_id) : null;
                return {
                    ...w,
                    bank_id: bank?.id || null,
                    bank_name: bank?.name || 'Instituição',
                    bank_color: bank?.brand_color || '#6366F1',
                    bank_active: bank?.active !== false,
                    product_name: prod?.name || 'Renda Fixa',
                    deposit_date: lot?.deposit_date ? String(lot.deposit_date).slice(0, 10) : null,
                };
            })
            .filter((item) => includeArchived || item.bank_active);

        return NextResponse.json({ withdrawals: enriched }, { headers: { 'Cache-Control': 'no-store' } });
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
        const productId = body.product_id ? String(body.product_id).trim() : null;
        const lotId = body.lot_id ? String(body.lot_id).trim() : null;
        const strategy: 'FIFO' | 'MIN_TAX' = body.strategy === 'MIN_TAX' ? 'MIN_TAX' : 'FIFO';
        const amountRequested = RoundingEngine.round(Number(body.amount), 2);
        const todayStr = getTodayBRT();
        const withdrawalDate = String(body.withdrawal_date || todayStr).slice(0, 10);
        const previewOnly = Boolean(body.preview);

        if (!bankId && !lotId) {
            return NextResponse.json({ error: 'Selecione a instituição ou o lote para resgate.' }, { status: 400 });
        }
        if (!Number.isFinite(amountRequested) || amountRequested <= 0) {
            return NextResponse.json({ error: 'Valor de resgate deve ser maior que zero.' }, { status: 400 });
        }
        if (!isValidYmd(withdrawalDate)) {
            return NextResponse.json({ error: 'Data de resgate inválida.' }, { status: 400 });
        }
        if (withdrawalDate > todayStr) {
            return NextResponse.json({ error: 'A data do resgate não pode ser futura.' }, { status: 400 });
        }

        const ctx = await evaluateCapitalPortfolio({
            userId: auth.user.id,
            targetDate: withdrawalDate,
        });

        const eligibleLots = ctx.summary.lots.filter((l) => {
            if (l.net_balance <= 0) return false;
            if (lotId) return l.lot_id === lotId;
            if (bankId && l.bank_id !== bankId) return false;
            if (productId && l.product_id !== productId) return false;
            return true;
        });

        const chosen = buildWithdrawalPlan(eligibleLots, amountRequested, strategy);

        if (amountRequested > chosen.totalAvailableNet + 0.01) {
            return NextResponse.json(
                {
                    error: `Saldo líquido disponível insuficiente (disponível: R$ ${chosen.totalAvailableNet.toFixed(2).replace('.', ',')}).`,
                },
                { status: 400 }
            );
        }

        // Alertas inteligentes de queda de imposto iminente (IOF <= 5d ou IR <= 7d)
        const taxWarnings: string[] = [];
        for (const item of chosen.plan) {
            if (item.iof_paid > 0 && item.days_until_iof_free > 0 && item.days_until_iof_free <= 5) {
                taxWarnings.push(
                    `Lote ${item.product_name} (${item.deposit_date}) zera o IOF em ${item.days_until_iof_free} dia(s), economizando R$ ${item.iof_paid.toFixed(2).replace('.', ',')}.`
                );
            } else if (item.days_until_next_ir_drop && item.days_until_next_ir_drop <= 7) {
                taxWarnings.push(
                    `Lote ${item.product_name} (${item.deposit_date}) cai de faixa de IR em ${item.days_until_next_ir_drop} dia(s).`
                );
            }
        }

        if (previewOnly) {
            const fifoSim = strategy === 'FIFO' ? chosen : buildWithdrawalPlan(eligibleLots, amountRequested, 'FIFO');
            const minTaxSim = strategy === 'MIN_TAX' ? chosen : buildWithdrawalPlan(eligibleLots, amountRequested, 'MIN_TAX');
            const taxSavings = RoundingEngine.round(
                Math.max(0, fifoSim.totals.total_taxes_paid - minTaxSim.totals.total_taxes_paid),
                2
            );
            return NextResponse.json({
                preview: true,
                totals: chosen.totals,
                breakdown: chosen.plan,
                tax_warnings: taxWarnings,
                optimizer: {
                    fifo_taxes: fifoSim.totals.total_taxes_paid,
                    min_tax_taxes: minTaxSim.totals.total_taxes_paid,
                    potential_savings: taxSavings,
                },
            });
        }

        // CORRIGIDO P0: calcula saldo real considerando TODOS os resgates (inclusive posteriores em resgates retroativos)
        const rawLotMap = new Map(ctx.rawLots.map((l) => [l.id, l]));
        const allWithdrawnByLot = new Map<string, number>();
        for (const w of ctx.withdrawals) {
            allWithdrawnByLot.set(w.lot_id, (allWithdrawnByLot.get(w.lot_id) || 0) + (Number(w.principal_withdrawn) || 0));
        }

        // Valida antes de escrever para nunca estourar initial_principal
        const finalLotUpdates: Array<{
            lotId: string;
            prevBalance: number;
            prevStatus: string;
            newBalance: number;
            newStatus: 'ACTIVE' | 'PARTIAL_WITHDRAWN' | 'CLOSED';
        }> = [];

        for (const item of chosen.plan) {
            const rawLot = rawLotMap.get(item.lot_id);
            if (!rawLot) throw new Error('Lote não encontrado na validação.');
            const totalWithdrawnAfter = RoundingEngine.round(
                (allWithdrawnByLot.get(item.lot_id) || 0) + item.principal_withdrawn,
                2
            );
            if (totalWithdrawnAfter > Number(rawLot.initial_principal) + 0.05) {
                return NextResponse.json(
                    { error: 'Este resgate retroativo excederia o principal disponível considerando resgates posteriores já registrados.' },
                    { status: 400 }
                );
            }
            const newBal = Math.max(0, RoundingEngine.round(Number(rawLot.initial_principal) - totalWithdrawnAfter, 2));
            finalLotUpdates.push({
                lotId: item.lot_id,
                prevBalance: Number(rawLot.current_balance),
                prevStatus: rawLot.status,
                newBalance: newBal,
                newStatus: newBal < 0.01 ? 'CLOSED' : 'PARTIAL_WITHDRAWN',
            });
        }

        const insertedIds: string[] = [];
        const updatedLots: typeof finalLotUpdates = [];

        try {
            for (let i = 0; i < chosen.plan.length; i++) {
                const item = chosen.plan[i];
                const lotUpd = finalLotUpdates[i];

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
                        current_balance: lotUpd.newBalance,
                        status: lotUpd.newStatus,
                    })
                    .eq('id', lotUpd.lotId);

                if (uErr) throw uErr;
                updatedLots.push(lotUpd);
            }
        } catch (execErr) {
            if (insertedIds.length > 0) {
                await supabaseAdmin.from('withdrawals').delete().in('id', insertedIds);
            }
            for (const prev of updatedLots) {
                await supabaseAdmin
                    .from('investment_lots')
                    .update({ current_balance: prev.prevBalance, status: prev.prevStatus })
                    .eq('id', prev.lotId);
            }
            throw execErr;
        }

        return NextResponse.json({
            success: true,
            totals: chosen.totals,
            breakdown: chosen.plan,
            tax_warnings: taxWarnings,
        });
    } catch (err) {
        console.error('Error in POST /api/capital/withdrawals:', err);
        return NextResponse.json({ error: 'Falha ao processar resgate.' }, { status: 500 });
    }
}

/**
 * Estorna um resgate individual e recalcula atomicamente o saldo/status do lote original.
 */
export async function DELETE(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const { searchParams } = new URL(request.url);
        const id = searchParams.get('id');
        if (!id) {
            return NextResponse.json({ error: 'ID do resgate ausente.' }, { status: 400 });
        }

        const { data: wRow, error: findErr } = await supabaseAdmin
            .from('withdrawals')
            .select('id, lot_id, principal_withdrawn')
            .eq('id', id)
            .maybeSingle();

        if (findErr) throw findErr;
        if (!wRow) {
            return NextResponse.json({ error: 'Resgate não encontrado.' }, { status: 404 });
        }

        // Verifica ownership do lote pai
        const { data: lot, error: lotErr } = await supabaseAdmin
            .from('investment_lots')
            .select('id, initial_principal, status')
            .eq('id', wRow.lot_id)
            .or(buildUserScopeOr(auth.user.id))
            .maybeSingle();

        if (lotErr) throw lotErr;
        if (!lot) {
            return NextResponse.json({ error: 'Sem permissão para estornar este resgate.' }, { status: 403 });
        }

        const { error: delErr } = await supabaseAdmin.from('withdrawals').delete().eq('id', id);
        if (delErr) throw delErr;

        // Recalcula saldo exato do lote somando os resgates remanescentes
        const { data: remainingW } = await supabaseAdmin
            .from('withdrawals')
            .select('principal_withdrawn')
            .eq('lot_id', lot.id);

        const totalWithdrawn = RoundingEngine.round(
            (remainingW || []).reduce((acc, r) => acc + (Number(r.principal_withdrawn) || 0), 0),
            2
        );
        const restoredBalance = Math.max(
            0,
            RoundingEngine.round(Number(lot.initial_principal) - totalWithdrawn, 2)
        );
        const restoredStatus =
            restoredBalance < 0.01
                ? 'CLOSED'
                : totalWithdrawn > 0
                    ? 'PARTIAL_WITHDRAWN'
                    : 'ACTIVE';

        const { error: updErr } = await supabaseAdmin
            .from('investment_lots')
            .update({
                current_balance: restoredBalance,
                status: restoredStatus,
                closed_at: restoredStatus === 'CLOSED' ? undefined : null,
            })
            .eq('id', lot.id);

        if (updErr) throw updErr;

        return NextResponse.json({
            success: true,
            restored_balance: restoredBalance,
            restored_status: restoredStatus,
        });
    } catch (err) {
        console.error('Error in DELETE /api/capital/withdrawals:', err);
        return NextResponse.json({ error: 'Falha ao estornar resgate.' }, { status: 500 });
    }
}
