import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireN8nAuth, resolveAutomationUserId } from '@/lib/apiAuth';
import { diffCalendarDays, formatDateBR, getNowBRT, getSafeDueDateStr } from '@/utils/dateBrt';
import { roundMoney } from '@/utils/formatters';

export async function GET(request: Request) {
    const authErr = requireN8nAuth(request);
    if (authErr) return authErr;

    try {
        const { searchParams } = new URL(request.url);
        const statusFilter = searchParams.get('status') || 'all';
        const rawDays = Number(searchParams.get('days') ?? 3);
        const daysWindow = Number.isFinite(rawDays) && rawDays >= 0 ? Math.min(rawDays, 60) : 3;
        const userId = resolveAutomationUserId(request);

        const now = getNowBRT();
        const todayStr = now.dateStr;
        const currentYm = now.yearMonth;

        let propQuery = supabaseAdmin.from('imoveis').select('*').eq('ativo', true);
        if (userId) propQuery = propQuery.eq('user_id', userId);
        const { data: imoveis, error: propErr } = await propQuery;
        if (propErr) throw propErr;

        const eligibleImoveis = (imoveis || []).filter((im) => {
            if (!im.user_id) return false;
            if (im.data_inicio_contrato && String(im.data_inicio_contrato).slice(0, 7) > currentYm) return false;
            return true;
        });

        // Garante que o mês atual exista usando upsert seguro (evita duplicatas em chamadas concorrentes)
        if (eligibleImoveis.length > 0) {
            const propIds = eligibleImoveis.map((im) => im.id);
            const { data: currentMonthRows } = await supabaseAdmin
                .from('imoveis_pagamentos')
                .select('imovel_id')
                .in('imovel_id', propIds)
                .eq('mes_referencia', currentYm);

            const existingSet = new Set((currentMonthRows || []).map((r) => r.imovel_id));
            const missing = eligibleImoveis
                .filter((im) => !existingSet.has(im.id))
                .map((im) => ({
                    imovel_id: im.id,
                    user_id: im.user_id,
                    mes_referencia: currentYm,
                    status: 'pendente',
                    valor: 0,
                }));
            if (missing.length > 0) {
                await supabaseAdmin
                    .from('imoveis_pagamentos')
                    .upsert(missing, { onConflict: 'imovel_id,mes_referencia', ignoreDuplicates: true });
            }
        }

        let payQuery = supabaseAdmin
            .from('imoveis_pagamentos')
            .select('*, imovel:imoveis(*)')
            .neq('status', 'pago');
        if (userId) payQuery = payQuery.eq('user_id', userId);

        const { data: pagamentos, error: payErr } = await payQuery;
        if (payErr) throw payErr;

        const alerts: Array<Record<string, unknown>> = [];

        for (const p of pagamentos || []) {
            const imovel = p.imovel;
            if (!imovel || !imovel.ativo) continue;

            const [y, m] = String(p.mes_referencia).slice(0, 7).split('-').map(Number);
            if (!y || !m) continue;

            const dueDay = Number(imovel.dia_pagamento) || 10;
            const dueDateStr = getSafeDueDateStr(y, m, dueDay);
            const diffDays = diffCalendarDays(todayStr, dueDateStr);

            let alertType: 'overdue' | 'today' | 'upcoming' | null = null;
            if (diffDays < 0) alertType = 'overdue';
            else if (diffDays === 0) alertType = 'today';
            else if (diffDays <= daysWindow) alertType = 'upcoming';

            if (!alertType) continue;
            if (statusFilter !== 'all' && statusFilter !== alertType) continue;

            const valorAluguel = roundMoney(Number(imovel.valor_aluguel) || 0);
            const locatario = imovel.cliente_nome || 'Não informado';

            alerts.push({
                pagamento_id: p.id,
                imovel_id: imovel.id,
                imovel_nome: imovel.nome,
                locatario_nome: locatario,
                inquilino: locatario,
                telefone: imovel.telefone || '',
                valor: valorAluguel,
                valor_aluguel: valorAluguel,
                mes_referencia: p.mes_referencia,
                data_vencimento: dueDateStr,
                data_vencimento_br: formatDateBR(dueDateStr),
                dias_diferenca: diffDays,
                tipo_alerta: alertType,
                comando_confirmacao: `pago:${p.id}:aluguel`,
            });
        }

        alerts.sort((a, b) => Number(a.dias_diferenca) - Number(b.dias_diferenca));

        return NextResponse.json({
            success: true,
            date_brt: todayStr,
            count: alerts.length,
            alerts,
            data: alerts,
        });
    } catch (err) {
        console.error('Error in GET /api/n8n/rent:', err);
        return NextResponse.json({ error: 'Falha ao consultar aluguéis.' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    const authErr = requireN8nAuth(request);
    if (authErr) return authErr;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let body: Record<string, any>;
    try {
        body = (await request.json()) || {};
    } catch {
        return NextResponse.json({ error: 'JSON inválido no corpo da requisição.' }, { status: 400 });
    }

    try {
        const userId = resolveAutomationUserId(request);
        let pagamentoId: string | null = body.pagamento_id || body.id || null;
        const imovelId: string | null = body.imovel_id || null;

        if (!pagamentoId && typeof body.comando === 'string' && body.comando.toLowerCase().startsWith('pago:')) {
            const parts = body.comando.split(':');
            pagamentoId = parts[1]?.trim() || null;
        }

        const now = getNowBRT();

        let targetPayment: {
            id: string;
            imovel_id: string;
            mes_referencia: string;
            status: string;
            valor?: number | null;
            imovel?: { nome?: string; valor_aluguel?: number; cliente_nome?: string };
        } | null = null;

        if (pagamentoId) {
            let q = supabaseAdmin
                .from('imoveis_pagamentos')
                .select('*, imovel:imoveis(*)')
                .eq('id', pagamentoId);
            if (userId) q = q.eq('user_id', userId);
            const { data } = await q.maybeSingle();
            targetPayment = data;
        } else if (imovelId) {
            let q = supabaseAdmin
                .from('imoveis_pagamentos')
                .select('*, imovel:imoveis(*)')
                .eq('imovel_id', imovelId)
                .neq('status', 'pago')
                .order('mes_referencia', { ascending: true })
                .limit(1);
            if (userId) q = q.eq('user_id', userId);
            const { data } = await q.maybeSingle();
            targetPayment = data;
        }

        if (!targetPayment) {
            return NextResponse.json({ error: 'Pagamento de aluguel não encontrado.' }, { status: 404 });
        }

        // Idempotência: evita sobrescrever pago_em em retries do WhatsApp
        if (targetPayment.status === 'pago') {
            return NextResponse.json({
                success: true,
                already_paid: true,
                pagamento_id: targetPayment.id,
                imovel_nome: targetPayment.imovel?.nome || 'Imóvel',
                message: `ℹ️ Aluguel de *${targetPayment.imovel?.nome || 'Imóvel'}* (${targetPayment.mes_referencia}) já estava registrado como PAGO.`,
            });
        }

        const rawValor = body.valor !== undefined ? Number(body.valor) : NaN;
        const valorPago =
            Number.isFinite(rawValor) && rawValor > 0
                ? roundMoney(rawValor)
                : roundMoney(Number(targetPayment.imovel?.valor_aluguel || 0));

        const paidIso = new Date().toISOString();

        const { error: updErr } = await supabaseAdmin
            .from('imoveis_pagamentos')
            .update({
                status: 'pago',
                pago_em: paidIso,
                valor: valorPago,
            })
            .eq('id', targetPayment.id);

        if (updErr) throw updErr;

        return NextResponse.json({
            success: true,
            already_paid: false,
            pagamento_id: targetPayment.id,
            imovel_nome: targetPayment.imovel?.nome || 'Imóvel',
            locatario_nome: targetPayment.imovel?.cliente_nome || '',
            valor_pago: valorPago,
            mes_referencia: targetPayment.mes_referencia,
            pago_em_brt: `${formatDateBR(now.dateStr)} ${now.timeStr}`,
            message: `✅ Aluguel de *${targetPayment.imovel?.nome || 'Imóvel'}* (${targetPayment.mes_referencia}) marcado como PAGO (*R$ ${valorPago.toFixed(2).replace('.', ',')}*).`,
        });
    } catch (err) {
        console.error('Error in POST /api/n8n/rent:', err);
        return NextResponse.json({ error: 'Falha ao confirmar pagamento de aluguel.' }, { status: 500 });
    }
}
