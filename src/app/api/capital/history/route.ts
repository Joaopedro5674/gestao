import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireAuthenticatedUser } from '@/lib/apiAuth';
import { buildUserScopeOr } from '@/services/capitalService';
import { RoundingEngine } from '@/engine/roundingEngine';
import { addDaysYmd, getTodayBRT } from '@/utils/dateBrt';

export async function GET(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const { searchParams } = new URL(request.url);
        const daysParam = Math.min(365, Math.max(7, Number(searchParams.get('days') || 90)));
        const cutoffDate = addDaysYmd(getTodayBRT(), -daysParam);

        const [lotsRes, versionsRes, productsRes, banksRes] = await Promise.all([
            supabaseAdmin
                .from('investment_lots')
                .select('id, product_rule_version_id')
                .or(buildUserScopeOr(auth.user.id)),
            supabaseAdmin.from('product_rule_versions').select('id, product_id'),
            supabaseAdmin.from('products').select('id, bank_id'),
            supabaseAdmin.from('banks').select('id, active'),
        ]);

        if (lotsRes.error) throw lotsRes.error;

        const versionToProduct = new Map((versionsRes.data || []).map((v) => [v.id, v.product_id]));
        const productToBank = new Map((productsRes.data || []).map((p) => [p.id, p.bank_id]));
        const activeBankIds = new Set(
            (banksRes.data || []).filter((b) => b.active !== false).map((b) => b.id)
        );

        // Exclui lotes de instituições arquivadas/desativadas para não poluir gráficos e snapshots
        const lotIds = (lotsRes.data || [])
            .filter((l) => {
                const prodId = versionToProduct.get(l.product_rule_version_id);
                const bankId = prodId ? productToBank.get(prodId) : null;
                return !bankId || activeBankIds.has(bankId);
            })
            .map((l) => l.id);

        if (lotIds.length === 0) {
            return NextResponse.json({ history: [] }, { headers: { 'Cache-Control': 'no-store' } });
        }

        // CORRIGIDO P1: consulta por janela de datas (evita truncar o último dia em .limit(400) gerando queda falsa)
        const { data: snapshots, error } = await supabaseAdmin
            .from('daily_snapshots')
            .select('*')
            .in('lot_id', lotIds)
            .gte('snapshot_date', cutoffDate)
            .order('snapshot_date', { ascending: false });

        if (error) throw error;

        const byDate = new Map<
            string,
            {
                date: string;
                net_balance: number;
                gross_balance: number;
                net_yield_day: number;
                iof_accumulated: number;
                ir_accumulated: number;
                cdi_used: number;
                lot_count: number;
            }
        >();

        for (const s of snapshots || []) {
            const netVal = Number(s.net_balance) || 0;
            const grossVal = Number(s.gross_balance) || 0;
            // Descarta snapshots legados corrompidos com saldo negativo
            if (netVal < 0 || grossVal < 0) continue;

            const d = String(s.snapshot_date).slice(0, 10);
            const existing = byDate.get(d) || {
                date: d,
                net_balance: 0,
                gross_balance: 0,
                net_yield_day: 0,
                iof_accumulated: 0,
                ir_accumulated: 0,
                cdi_used: Number(s.cdi_used) || 0,
                lot_count: 0,
            };

            existing.net_balance = RoundingEngine.round(existing.net_balance + netVal, 2);
            existing.gross_balance = RoundingEngine.round(existing.gross_balance + grossVal, 2);
            existing.net_yield_day = RoundingEngine.round(existing.net_yield_day + (Number(s.net_yield_day) || 0), 2);
            existing.iof_accumulated = RoundingEngine.round(existing.iof_accumulated + (Number(s.iof_accumulated) || 0), 2);
            existing.ir_accumulated = RoundingEngine.round(existing.ir_accumulated + (Number(s.ir_accumulated) || 0), 2);
            existing.lot_count += 1;

            byDate.set(d, existing);
        }

        const history = Array.from(byDate.values()).sort((a, b) => b.date.localeCompare(a.date));
        return NextResponse.json({ history }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (err) {
        console.error('Error in GET /api/capital/history:', err);
        return NextResponse.json({ error: 'Falha ao carregar histórico de snapshots.' }, { status: 500 });
    }
}
