import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireAuthenticatedUser } from '@/lib/apiAuth';

export async function GET(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const { data, error } = await supabaseAdmin
            .from('banks')
            .select('*')
            .eq('active', true)
            .order('name', { ascending: true });

        if (error) throw error;
        return NextResponse.json({ banks: data || [] });
    } catch (err) {
        console.error('Error in GET /api/capital/banks:', err);
        return NextResponse.json({ error: 'Falha ao listar instituições.' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const body = await request.json();
        const name = String(body.name || '').trim();
        const brandColor = String(body.brand_color || '#6366F1').trim();
        const safeColor = /^#[0-9A-Fa-f]{6}$/.test(brandColor) ? brandColor : '#6366F1';

        if (!name || name.length < 2) {
            return NextResponse.json({ error: 'Nome da instituição é obrigatório.' }, { status: 400 });
        }

        const code = String(body.code || name)
            .toUpperCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^A-Z0-9]+/g, '_')
            .replace(/^_|_$/g, '')
            .slice(0, 24) || `BANK_${Date.now()}`;

        // Verifica se já existe um banco com esse código (ex: arquivado anteriormente)
        const { data: existing } = await supabaseAdmin
            .from('banks')
            .select('*')
            .eq('code', code)
            .maybeSingle();

        if (existing) {
            if (!existing.active) {
                const { data: reactivated, error: reactErr } = await supabaseAdmin
                    .from('banks')
                    .update({ name, brand_color: safeColor, active: true })
                    .eq('id', existing.id)
                    .select()
                    .single();
                if (reactErr) throw reactErr;
                return NextResponse.json({ bank: reactivated, reactivated: true }, { status: 200 });
            }
            return NextResponse.json(
                { error: 'Já existe uma instituição ativa com este nome/código.' },
                { status: 409 }
            );
        }

        const { data, error } = await supabaseAdmin
            .from('banks')
            .insert({
                name,
                code,
                brand_color: safeColor,
                active: true,
            })
            .select()
            .single();

        if (error) throw error;
        return NextResponse.json({ bank: data }, { status: 201 });
    } catch (err) {
        console.error('Error in POST /api/capital/banks:', err);
        return NextResponse.json({ error: 'Falha ao cadastrar instituição.' }, { status: 500 });
    }
}

export async function PUT(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const body = await request.json();
        const id = String(body.id || '').trim();
        const name = String(body.name || '').trim();
        const brandColor = String(body.brand_color || '#6366F1').trim();

        if (!id || !name) {
            return NextResponse.json({ error: 'ID e nome são obrigatórios.' }, { status: 400 });
        }

        const { data, error } = await supabaseAdmin
            .from('banks')
            .update({
                name,
                brand_color: /^#[0-9A-Fa-f]{6}$/.test(brandColor) ? brandColor : '#6366F1',
            })
            .eq('id', id)
            .select()
            .single();

        if (error) throw error;
        return NextResponse.json({ bank: data });
    } catch (err) {
        console.error('Error in PUT /api/capital/banks:', err);
        return NextResponse.json({ error: 'Falha ao atualizar instituição.' }, { status: 500 });
    }
}

export async function DELETE(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const { searchParams } = new URL(request.url);
        const id = searchParams.get('id');
        if (!id) {
            return NextResponse.json({ error: 'ID da instituição ausente.' }, { status: 400 });
        }

        const { data: products } = await supabaseAdmin
            .from('products')
            .select('id')
            .eq('bank_id', id);

        if (products && products.length > 0) {
            // Cascata limpa: desativa produtos vinculados para não ficarem órfãos em modais de aporte
            await supabaseAdmin.from('products').update({ active: false }).eq('bank_id', id);
            const { error: softErr } = await supabaseAdmin
                .from('banks')
                .update({ active: false })
                .eq('id', id);
            if (softErr) throw softErr;
            return NextResponse.json({ success: true, archived: true });
        }

        const { error } = await supabaseAdmin.from('banks').delete().eq('id', id);
        if (error) throw error;
        return NextResponse.json({ success: true, archived: false });
    } catch (err) {
        console.error('Error in DELETE /api/capital/banks:', err);
        return NextResponse.json({ error: 'Não foi possível excluir a instituição.' }, { status: 500 });
    }
}
