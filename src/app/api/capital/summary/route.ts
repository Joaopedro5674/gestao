import { NextResponse } from 'next/server';
import { requireAuthenticatedUser } from '@/lib/apiAuth';
import { evaluateCapitalPortfolio } from '@/services/capitalService';
import { getTodayBRT, isValidYmd } from '@/utils/dateBrt';

export async function GET(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const { searchParams } = new URL(request.url);
        const dateParam = searchParams.get('date');
        const targetDate = isValidYmd(dateParam) ? dateParam : getTodayBRT();

        const ctx = await evaluateCapitalPortfolio({
            userId: auth.user.id,
            targetDate,
        });

        return NextResponse.json(ctx.summary, {
            headers: { 'Cache-Control': 'no-store' },
        });
    } catch (err) {
        console.error('Error in GET /api/capital/summary:', err);
        return NextResponse.json(
            { error: 'Falha ao calcular resumo patrimonial.' },
            { status: 500 }
        );
    }
}
