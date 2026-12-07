import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireAuthenticatedUser } from '@/lib/apiAuth';
import { buildUserScopeOr } from '@/services/capitalService';
import { getTodayBRT } from '@/utils/dateBrt';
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
        const depositDate = String(body.deposit_date || getTodayBRT()).slice(0, 10);
        const notes = body.notes ? String(body.notes).trim().slice(0, 300) : null;

        if (!ruleVersionId) {
            return NextResponse.json({ error: 'Selecione o produto/instituição do aporte.' }, { status: 400 });
        }
        if (!Number.isFinite(principal) || principal <= 0) {
            return NextResponse.json({ error: 'Valor do aporte deve ser maior que zero.' }, { status: 400 });
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(depositDate)) {
            return NextResponse.json({ error: 'Data do aporte inválida.' }, { status: 400 });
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

        // Remove registros filhos antes de apagar o lote (evita erro de FK)
        await supabaseAdmin.from('daily_snapshots').delete().eq('lot_id', id);
        await supabaseAdmin.from('withdrawals').delete().eq('lot_id', id);

        const { error } = await supabaseAdmin
            .from('investment_lots')
            .delete()
            .eq('id', id)
            .or(buildUserScopeOr(auth.user.id));

        if (error) throw error;
        return NextResponse.json({ success: true });
    } catch (err) {
        console.error('Error in DELETE /api/capital/lots:', err);
        return NextResponse.json({ error: 'Falha ao excluir lote.' }, { status: 500 });
    }
}
