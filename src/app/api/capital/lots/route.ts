import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireAuthenticatedUser } from '@/lib/apiAuth';
import { buildUserScopeOr } from '@/services/capitalService';
import { getTodayBRT, isValidYmd } from '@/utils/dateBrt';
import { RoundingEngine } from '@/engine/roundingEngine';

export async function GET(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const { data, error } = await supabaseAdmin
            .from('investment_lots')
            .select('*')
            .or(buildUserScopeOr(auth.user.id))
            .order('deposit_date', { ascending: false });

        if (error) throw error;
        return NextResponse.json({ lots: data || [] });
    } catch (err) {
        console.error('Error in GET /api/capital/lots:', err);
        return NextResponse.json({ error: 'Falha ao listar lotes.' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const body = await request.json();
        const ruleVersionId = String(body.product_rule_version_id || '').trim();
        const principal = RoundingEngine.round(Number(body.initial_principal ?? body.amount), 2);
        const todayStr = getTodayBRT();
        const depositDate = String(body.deposit_date || todayStr).slice(0, 10);
        const notes = body.notes ? String(body.notes).trim().slice(0, 300) : null;

        if (!ruleVersionId) {
            return NextResponse.json({ error: 'Selecione o produto/instituição do aporte.' }, { status: 400 });
        }
        if (!Number.isFinite(principal) || principal <= 0) {
            return NextResponse.json({ error: 'Valor do aporte deve ser maior que zero.' }, { status: 400 });
        }
        if (!isValidYmd(depositDate)) {
            return NextResponse.json({ error: 'Data do aporte inválida.' }, { status: 400 });
        }
        if (depositDate > todayStr) {
            return NextResponse.json({ error: 'A data do aporte não pode ser futura.' }, { status: 400 });
        }

        // Verifica se a regra existe
        const { data: ruleExists } = await supabaseAdmin
            .from('product_rule_versions')
            .select('id')
            .eq('id', ruleVersionId)
            .maybeSingle();

        if (!ruleExists) {
            return NextResponse.json({ error: 'Regra de produto não encontrada.' }, { status: 404 });
        }

        const { data, error } = await supabaseAdmin
            .from('investment_lots')
            .insert({
                user_id: auth.user.id,
                product_rule_version_id: ruleVersionId,
                deposit_date: depositDate,
                initial_principal: principal,
                current_balance: principal,
                status: 'ACTIVE',
                notes,
            })
            .select()
            .single();

        if (error) throw error;
        return NextResponse.json({ lot: data }, { status: 201 });
    } catch (err) {
        console.error('Error in POST /api/capital/lots:', err);
        return NextResponse.json({ error: 'Falha ao registrar aporte.' }, { status: 500 });
    }
}

export async function DELETE(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const { searchParams } = new URL(request.url);
        const id = searchParams.get('id');
        if (!id) {
            return NextResponse.json({ error: 'ID do lote ausente.' }, { status: 400 });
        }

        // CORRIGIDO P0 (IDOR): verifica ownership do lote ANTES de excluir daily_snapshots e withdrawals!
        const { data: ownedLot, error: ownErr } = await supabaseAdmin
            .from('investment_lots')
            .select('id')
            .eq('id', id)
            .or(buildUserScopeOr(auth.user.id))
            .maybeSingle();

        if (ownErr) throw ownErr;
        if (!ownedLot) {
            return NextResponse.json({ error: 'Lote não encontrado ou sem permissão.' }, { status: 404 });
        }

        const { error: snapErr } = await supabaseAdmin.from('daily_snapshots').delete().eq('lot_id', id);
        if (snapErr) throw snapErr;

        const { error: withErr } = await supabaseAdmin.from('withdrawals').delete().eq('lot_id', id);
        if (withErr) throw withErr;

        const { error: delErr } = await supabaseAdmin
            .from('investment_lots')
            .delete()
            .eq('id', id)
            .or(buildUserScopeOr(auth.user.id));

        if (delErr) throw delErr;
        return NextResponse.json({ success: true });
    } catch (err) {
        console.error('Error in DELETE /api/capital/lots:', err);
        return NextResponse.json({ error: 'Falha ao excluir lote.' }, { status: 500 });
    }
}
