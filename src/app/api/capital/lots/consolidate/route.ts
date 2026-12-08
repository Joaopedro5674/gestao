import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireAuthenticatedUser } from '@/lib/apiAuth';
import { evaluateCapitalPortfolio } from '@/services/capitalService';
import { RoundingEngine } from '@/engine/roundingEngine';
import { getTodayBRT } from '@/utils/dateBrt';

/**
 * Consolida múltiplos lotes do MESMO produto (product_rule_version_id),
 * gravando `closed_at` para preservar o histórico da Máquina do Tempo e
 * revertendo os lotes originais caso a inserção do lote consolidado falhe.
 */
export async function POST(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const body = await request.json();
        const bankId = String(body.bank_id || '').trim();
        const productRuleVersionId = body.product_rule_version_id ? String(body.product_rule_version_id) : null;
        const preservePrincipalBasis = Boolean(body.preserve_principal_basis);

        if (!bankId) {
            return NextResponse.json({ error: 'ID do banco obrigatório.' }, { status: 400 });
        }

        const todayStr = getTodayBRT();
        const ctx = await evaluateCapitalPortfolio({
            userId: auth.user.id,
            targetDate: todayStr,
        });

        const bankLots = ctx.summary.lots.filter(
            (l) => l.bank_id === bankId && (!productRuleVersionId || l.product_rule_version_id === productRuleVersionId)
        );

        const groups = new Map<string, typeof bankLots>();
        for (const lot of bankLots) {
            const list = groups.get(lot.product_rule_version_id) || [];
            list.push(lot);
            groups.set(lot.product_rule_version_id, list);
        }

        let consolidatedGroups = 0;
        let lotsClosed = 0;

        for (const [ruleId, groupLots] of groups.entries()) {
            if (groupLots.length <= 1) continue;

            // Usa base líquida (simulando resgate + reaplicação) ou saldo bruto caso o usuário queira preservar capital composto
            const newAmount = RoundingEngine.round(
                groupLots.reduce((a, l) => a + (preservePrincipalBasis ? l.gross_balance : l.net_balance), 0),
                2
            );
            const lotIds = groupLots.map((l) => l.lot_id);

            // Salva estado anterior para rollback seguro
            const prevStates = groupLots.map((l) => ({
                id: l.lot_id,
                current_balance: l.effective_principal,
                status: l.status,
            }));

            let { error: closeErr } = await supabaseAdmin
                .from('investment_lots')
                .update({ status: 'CLOSED', current_balance: 0, closed_at: todayStr })
                .in('id', lotIds);

            if (closeErr && /closed_at/i.test(closeErr.message)) {
                const retry = await supabaseAdmin
                    .from('investment_lots')
                    .update({ status: 'CLOSED', current_balance: 0 })
                    .in('id', lotIds);
                closeErr = retry.error;
            }
            if (closeErr) throw closeErr;

            const { error: createErr } = await supabaseAdmin.from('investment_lots').insert({
                user_id: auth.user.id,
                product_rule_version_id: ruleId,
                deposit_date: todayStr,
                initial_principal: newAmount,
                current_balance: newAmount,
                status: 'ACTIVE',
                notes: `Consolidação de ${groupLots.length} lotes de ${groupLots[0].product_name} em ${todayStr}`,
            });

            if (createErr) {
                // Rollback dos lotes fechados para não perder saldo do usuário
                for (const prev of prevStates) {
                    await supabaseAdmin
                        .from('investment_lots')
                        .update({ status: prev.status, current_balance: prev.current_balance, closed_at: null })
                        .eq('id', prev.id);
                }
                throw createErr;
            }

            consolidatedGroups += 1;
            lotsClosed += groupLots.length;
        }

        if (consolidatedGroups === 0) {
            return NextResponse.json(
                { error: 'Não há múltiplos lotes do mesmo produto para consolidar nesta instituição.' },
                { status: 400 }
            );
        }

        return NextResponse.json({
            success: true,
            consolidated_groups: consolidatedGroups,
            lots_closed: lotsClosed,
        });
    } catch (err) {
        console.error('Error in POST /api/capital/lots/consolidate:', err);
        return NextResponse.json({ error: 'Falha ao consolidar lotes.' }, { status: 500 });
    }
}
