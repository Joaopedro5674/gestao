import { NextResponse } from 'next/server';
import { requireAuthenticatedUser } from '@/lib/apiAuth';
import { rolloverMaturedLot } from '@/services/capitalService';

/**
 * Reaplicação manual em 1 clique de um lote RDB/CDB (usa o mesmo motor atômico do cron automático).
 */
export async function POST(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const body = await request.json();
        const lotId = String(body.lot_id || '').trim();
        const rolloverDate = body.rollover_date ? String(body.rollover_date).slice(0, 10) : null;

        if (!lotId) {
            return NextResponse.json({ error: 'ID do lote é obrigatório.' }, { status: 400 });
        }

        const result = await rolloverMaturedLot({
            lotId,
            userId: auth.user.id,
            rolloverDate,
            auto: false,
        });

        return NextResponse.json({
            success: true,
            ...result,
        });
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha ao reaplicar lote vencido.';
        const status = /não encontrado|já encerrado|já foi reaplicado/i.test(msg)
            ? 404
            : /futura|anterior|obrigatório|indisponível/i.test(msg)
                ? 400
                : 500;
        console.error('Error in POST /api/capital/lots/rollover:', err);
        return NextResponse.json({ error: msg }, { status });
    }
}
