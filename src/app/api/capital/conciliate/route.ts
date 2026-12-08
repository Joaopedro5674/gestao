import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireAuthenticatedUser } from '@/lib/apiAuth';
import { buildUserScopeOr, evaluateCapitalPortfolio } from '@/services/capitalService';
import { DivergenceValidator } from '@/engine/divergenceValidator';
import { RoundingEngine } from '@/engine/roundingEngine';
import { getTodayBRT } from '@/utils/dateBrt';

export async function GET(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        // CORRIGIDO P0: ordena por check_date (funciona mesmo se created_at ainda não existir na tabela!)
        const [metricsRes, banksRes] = await Promise.all([
            supabaseAdmin
                .from('divergence_metrics')
                .select('*')
                .or(buildUserScopeOr(auth.user.id))
                .order('check_date', { ascending: false })
                .limit(30),
            supabaseAdmin.from('banks').select('id, name, brand_color'),
        ]);

        if (metricsRes.error) throw metricsRes.error;
        const banksMap = new Map((banksRes.data || []).map((b) => [b.id, b]));

        const history = (metricsRes.data || []).map((m) => ({
            ...m,
            bank_name: banksMap.get(m.bank_id)?.name || 'Instituição',
            bank_color: banksMap.get(m.bank_id)?.brand_color || '#6366F1',
        }));

        return NextResponse.json({ history });
    } catch (err) {
        console.error('Error in GET /api/capital/conciliate:', err);
        return NextResponse.json({ error: 'Falha ao carregar histórico de conciliações.' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const body = await request.json();
        const bankId = String(body.bank_id || '').trim();
        const userReportedBalance = RoundingEngine.round(Number(body.user_reported_balance), 2);
        const autoAdjust = Boolean(body.auto_adjust);
        const checkDate = getTodayBRT();

        if (!bankId || !Number.isFinite(userReportedBalance) || userReportedBalance < 0) {
            return NextResponse.json({ error: 'Instituição e saldo válido são obrigatórios.' }, { status: 400 });
        }

        const ctx = await evaluateCapitalPortfolio({
            userId: auth.user.id,
            targetDate: checkDate,
        });

        const bankSummary = ctx.summary.banks.find((b) => b.id === bankId);
        const engineCalculatedBalance = bankSummary?.net_balance ?? 0;

        const audit = DivergenceValidator.auditDivergence(userReportedBalance, engineCalculatedBalance);
        let finalStatus = audit.status;
        let adjustmentNotes = audit.message;

        if (autoAdjust && Math.abs(audit.divergenceCents) >= 0.01) {
            const bankLots = ctx.summary.lots
                .filter((l) => l.bank_id === bankId)
                .sort((a, b) => b.deposit_date.localeCompare(a.deposit_date));

            if (audit.divergenceCents > 0) {
                if (bankLots.length > 0) {
                    const targetLot = bankLots[0];
                    // Escala proporcional pelo fator (principal / net_balance) para evitar overshoot de juros retroativos!
                    const netPerPrincipal =
                        targetLot.effective_principal > 0 && targetLot.net_balance > 0
                            ? targetLot.net_balance / targetLot.effective_principal
                            : 1;
                    const scaledDelta = RoundingEngine.round(audit.divergenceCents / netPerPrincipal, 2);
                    const updatedPrincipal = RoundingEngine.round(targetLot.initial_principal + scaledDelta, 2);
                    const updatedBalance = RoundingEngine.round(targetLot.effective_principal + scaledDelta, 2);

                    const { error: updErr } = await supabaseAdmin
                        .from('investment_lots')
                        .update({
                            initial_principal: updatedPrincipal,
                            current_balance: updatedBalance,
                            notes: `${targetLot.notes ? `${targetLot.notes} | ` : ''}Ajuste conciliação ${checkDate}: +R$ ${scaledDelta.toFixed(2)}`,
                        })
                        .eq('id', targetLot.lot_id);

                    if (updErr) throw updErr;
                    finalStatus = 'ADJUSTED';
                    adjustmentNotes = `Ajuste calibrado de +R$ ${scaledDelta.toFixed(2).replace('.', ',')} aplicado ao lote mais recente (convergência exata sem criar IOF adicional).`;
                } else {
                    const { data: prod } = await supabaseAdmin
                        .from('products')
                        .select('id')
                        .eq('bank_id', bankId)
                        .eq('active', true)
                        .limit(1)
                        .maybeSingle();
                    const { data: rule } = prod
                        ? await supabaseAdmin
                            .from('product_rule_versions')
                            .select('id')
                            .eq('product_id', prod.id)
                            .order('version_number', { ascending: false })
                            .limit(1)
                            .maybeSingle()
                        : { data: null };

                    if (rule?.id) {
                        const { error: insErr } = await supabaseAdmin.from('investment_lots').insert({
                            user_id: auth.user.id,
                            product_rule_version_id: rule.id,
                            deposit_date: checkDate,
                            initial_principal: audit.divergenceCents,
                            current_balance: audit.divergenceCents,
                            status: 'ACTIVE',
                            notes: `Ajuste inicial de conciliação (${checkDate})`,
                        });
                        if (insErr) throw insErr;
                        finalStatus = 'ADJUSTED';
                        adjustmentNotes = `Lote de ajuste inicial (+R$ ${audit.divergenceCents.toFixed(2).replace('.', ',')}) criado.`;
                    } else {
                        adjustmentNotes = 'Cadastre ao menos um produto/regra para esta instituição antes de aplicar ajuste automático.';
                    }
                }
            } else {
                let remainingNetDeduction = Math.abs(audit.divergenceCents);
                let appliedTotal = 0;

                for (const lot of bankLots) {
                    if (remainingNetDeduction < 0.01) break;
                    const netPerPrincipal =
                        lot.effective_principal > 0 && lot.net_balance > 0
                            ? lot.net_balance / lot.effective_principal
                            : 1;
                    const neededPrincipal = RoundingEngine.round(remainingNetDeduction / netPerPrincipal, 2);
                    const deductPrincipal = Math.min(neededPrincipal, lot.effective_principal);
                    if (deductPrincipal < 0.01) continue;

                    const newInitial = Math.max(0, RoundingEngine.round(lot.initial_principal - deductPrincipal, 2));
                    const newCurrent = Math.max(0, RoundingEngine.round(lot.effective_principal - deductPrincipal, 2));

                    const { error: dedErr } = await supabaseAdmin
                        .from('investment_lots')
                        .update({
                            initial_principal: newInitial,
                            current_balance: newCurrent,
                            status: newCurrent < 0.01 ? 'CLOSED' : lot.status,
                            notes: `${lot.notes ? `${lot.notes} | ` : ''}Ajuste conciliação ${checkDate}: -R$ ${deductPrincipal.toFixed(2)}`,
                        })
                        .eq('id', lot.lot_id);

                    if (dedErr) throw dedErr;
                    appliedTotal = RoundingEngine.round(appliedTotal + deductPrincipal * netPerPrincipal, 2);
                    remainingNetDeduction = RoundingEngine.round(Math.max(0, remainingNetDeduction - deductPrincipal * netPerPrincipal), 2);
                }

                if (appliedTotal >= 0.01) {
                    finalStatus = remainingNetDeduction < 0.05 ? 'ADJUSTED' : 'DIVERGENT';
                    adjustmentNotes =
                        remainingNetDeduction < 0.05
                            ? `Dedução calibrada de R$ ${Math.abs(audit.divergenceCents).toFixed(2).replace('.', ',')} aplicada sem gerar lotes negativos.`
                            : `Dedução parcial aplicada; ainda restam R$ ${remainingNetDeduction.toFixed(2).replace('.', ',')} sem saldo em lotes.`;
                }
            }
        }

        const { data: metric, error: mErr } = await supabaseAdmin
            .from('divergence_metrics')
            .insert({
                user_id: auth.user.id,
                bank_id: bankId,
                check_date: checkDate,
                user_reported_balance: audit.userReported,
                engine_calculated_balance: audit.calculated,
                divergence_cents: audit.divergenceCents,
                status: finalStatus,
                adjustment_notes: adjustmentNotes,
            })
            .select()
            .single();

        if (mErr) throw mErr;

        return NextResponse.json({
            audit: {
                ...audit,
                status: finalStatus,
                message: adjustmentNotes,
            },
            metric,
        });
    } catch (err) {
        console.error('Error in POST /api/capital/conciliate:', err);
        return NextResponse.json({ error: 'Falha ao auditar conciliação.' }, { status: 500 });
    }
}

export async function DELETE(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const { error } = await supabaseAdmin
            .from('divergence_metrics')
            .delete()
            .or(buildUserScopeOr(auth.user.id));

        if (error) throw error;
        return NextResponse.json({ success: true });
    } catch (err) {
        console.error('Error in DELETE /api/capital/conciliate:', err);
        return NextResponse.json({ error: 'Falha ao limpar histórico de conciliações.' }, { status: 500 });
    }
}
