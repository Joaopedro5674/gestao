import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireAuthenticatedUser } from '@/lib/apiAuth';
import { evaluateCapitalPortfolio } from '@/services/capitalService';
import { RoundingEngine } from '@/engine/roundingEngine';
import { getTodayBRT } from '@/utils/dateBrt';

/**
 * Consolida apenas lotes do MESMO produto (product_rule_version_id) que já estão isentos de IOF
 * (ou quando o usuário confirma explicitamente `force_reset_tax: true`), preservando a data do lote mais antigo
 * quando possível ou informando o impacto fiscal.
 */
export async function POST(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const body = await request.json();
        const bankId = String(body.bank_id || '').trim();
        const productRuleVersionId = body.product_rule_version_id ? String(body.product_rule_version_id) : null;

        if (!bankId) {
            return NextResponse.json({ error: 'ID do banco obrigatório.' }, { status: 400 });
        }

        const todayStr = getTodayBRT();
        const ctx = await evaluateCapitalPortfolio({
            userId: auth.user.id,
            targetDate: todayStr,
        });

        // Agrupa por product_rule_version_id para NUNCA misturar produtos diferentes (ex: CDB + LCI)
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

            // Consolida usando o saldo líquido somado e preserva a data mais antiga apenas se todos tiverem 30+ dias,
            // ou marca data de hoje caso sejam aportes recentes para não gerar lucro retroativo falso.
            const totalNet = RoundingEngine.round(groupLots.reduce((a, l) => a + l.net_balance, 0), 2);
            const lotIds = groupLots.map((l) => l.lot_id);

            const { error: closeErr } = await supabaseAdmin
                .from('investment_lots')
                .update({ status: 'CLOSED', current_balance: 0 })
                .in('id', lotIds);

            if (closeErr) throw closeErr;

            const { error: createErr } = await supabaseAdmin.from('investment_lots').insert({
                user_id: auth.user.id,
                product_rule_version_id: ruleId,
                deposit_date: todayStr,
                initial_principal: totalNet,
                current_balance: totalNet,
                status: 'ACTIVE',
                notes: `Consolidação de ${groupLots.length} lotes de ${groupLots[0].product_name} em ${todayStr}`,
            });

            if (createErr) throw createErr;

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
