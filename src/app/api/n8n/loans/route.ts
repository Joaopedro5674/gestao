import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireN8nAuth, resolveAutomationUserId } from '@/lib/apiAuth';
import { calcularVencimentoParcela } from '@/utils/loanEngine';
import { diffCalendarDays, formatDateBR, formatLocalDateISO, getNowBRT } from '@/utils/dateBrt';
import { roundMoney } from '@/utils/formatters';
import type { Emprestimo, EmprestimoMes } from '@/types';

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

        let loansQuery = supabaseAdmin.from('emprestimos').select('*').eq('status', 'ativo');
        if (userId) loansQuery = loansQuery.eq('user_id', userId);

        let allMesesQuery = supabaseAdmin
            .from('emprestimo_meses')
            .select('*')
            .order('mes_referencia', { ascending: true });
        if (userId) allMesesQuery = allMesesQuery.eq('user_id', userId);

        const [loansRes, allMesesRes, nisRes] = await Promise.all([
            loansQuery,
            allMesesQuery,
            supabaseAdmin.from('calendario_nis').select('final_nis, dia_pagamento'),
        ]);

        if (loansRes.error) throw loansRes.error;
        if (allMesesRes.error) throw allMesesRes.error;

        const nisCalendar: Record<number, number> = {};
        for (const row of nisRes.data || []) {
            nisCalendar[Number(row.final_nis)] = Number(row.dia_pagamento);
        }

        const loans = (loansRes.data || []) as Emprestimo[];
        const loansMap = new Map(loans.map((l) => [l.id, l]));
        const allMonths = (allMesesRes.data || []) as EmprestimoMes[];

        // Agrupa parcelas por empréstimo para calcular "Parcela X de Y (Faltam Z)"
        const monthsByLoan = new Map<string, EmprestimoMes[]>();
        for (const m of allMonths) {
            const list = monthsByLoan.get(m.emprestimo_id) || [];
            list.push(m);
            monthsByLoan.set(m.emprestimo_id, list);
        }

        const alerts: Array<Record<string, unknown>> = [];

        const classify = (dueDateStr: string): { type: 'overdue' | 'today' | 'upcoming' | null; diff: number } => {
            const diff = diffCalendarDays(todayStr, dueDateStr);
            if (diff < 0) return { type: 'overdue', diff };
            if (diff === 0) return { type: 'today', diff };
            if (diff <= daysWindow) return { type: 'upcoming', diff };
            return { type: null, diff };
        };

        // 1. Parcelas mensais (Modelo 2 e Cartão/NIS)
        for (const m of allMonths) {
            if (m.pago) continue;
            const emp = loansMap.get(m.emprestimo_id);
            if (!emp || emp.status !== 'ativo') continue;

            const dueObj = calcularVencimentoParcela(emp, m.mes_referencia, nisCalendar, m.data_vencimento);
            const dueDateStr = formatLocalDateISO(dueObj);
            const { type, diff } = classify(dueDateStr);

            if (!type) continue;
            if (statusFilter !== 'all' && statusFilter !== type) continue;

            const siblings = (monthsByLoan.get(emp.id) || []).sort((a, b) =>
                a.mes_referencia.localeCompare(b.mes_referencia)
            );
            const totalParcelas = siblings.length || emp.cartao_quantidade_meses || 1;
            const parcelaIdx = siblings.findIndex((s) => s.id === m.id);
            const parcelaAtual = parcelaIdx >= 0 ? parcelaIdx + 1 : 1;
            const parcelasRestantes = Math.max(0, totalParcelas - parcelaAtual);

            const isCartao = emp.tipo === 'cartao';
            const eventName =
                type === 'overdue'
                    ? 'loan.interest.overdue'
                    : type === 'today'
                        ? 'loan.interest.today'
                        : 'loan.interest.upcoming';

            alerts.push({
                id: m.id,
                mes_id: m.id,
                loan_id: emp.id,
                emprestimo_id: emp.id,
                event: eventName,
                tipo_registro: 'parcela_mensal',
                tipo_emprestimo: isCartao ? 'cartao_retirada' : 'comum_mensal',
                modalidade: isCartao ? 'cartao' : 'comum_mensal',
                cliente_nome: emp.cliente_nome,
                telefone: emp.telefone || '',
                mes_referencia: m.mes_referencia,
                valor_parcela: roundMoney(Number(m.valor_juros) || 0),
                parcela_atual: parcelaAtual,
                total_parcelas: totalParcelas,
                parcelas_restantes: parcelasRestantes,
                nis: isCartao ? emp.cartao_final_nis : null,
                cartao_final_nis: isCartao ? emp.cartao_final_nis : null,
                numero_cheque: emp.numero_cheque || null,
                observacoes: emp.observacoes || null,
                data_vencimento: dueDateStr,
                data_vencimento_br: formatDateBR(dueDateStr),
                dias_diferenca: diff,
                tipo_alerta: type,
                comando_confirmacao: `pago:${m.id}:juros`,
            });
        }

        // 2. Vencimento final (somente Empréstimo Comum — Cartão já é quitado integralmente pelas retiradas)
        for (const emp of loans) {
            if (emp.tipo === 'cartao' || !emp.data_fim) continue;

            const dueDateStr = emp.data_fim.slice(0, 10);
            const { type, diff } = classify(dueDateStr);

            if (!type) continue;
            if (statusFilter !== 'all' && statusFilter !== type) continue;

            const valorFinal = emp.cobranca_mensal
                ? roundMoney(Number(emp.valor_emprestado) || 0)
                : roundMoney((Number(emp.valor_emprestado) || 0) + (Number(emp.juros_total_contratado) || 0));

            const eventName =
                type === 'overdue'
                    ? 'loan.principal.overdue'
                    : type === 'today'
                        ? 'loan.principal.today'
                        : 'loan.principal.upcoming';

            alerts.push({
                id: emp.id,
                loan_id: emp.id,
                emprestimo_id: emp.id,
                event: eventName,
                tipo_registro: 'quitacao_final',
                tipo_emprestimo: emp.cobranca_mensal ? 'comum_mensal' : 'comum',
                modalidade: emp.cobranca_mensal ? 'comum_mensal' : 'comum',
                cliente_nome: emp.cliente_nome,
                telefone: emp.telefone || '',
                valor_emprestado: roundMoney(Number(emp.valor_emprestado) || 0),
                juros_total_contratado: roundMoney(Number(emp.juros_total_contratado) || 0),
                valor_parcela: valorFinal,
                numero_cheque: emp.numero_cheque || null,
                observacoes: emp.observacoes || null,
                data_vencimento: dueDateStr,
                data_vencimento_br: formatDateBR(dueDateStr),
                dias_diferenca: diff,
                tipo_alerta: type,
                comando_confirmacao: `pago:${emp.id}:emprestimo`,
            });
        }

        alerts.sort((a, b) => Number(a.dias_diferenca) - Number(b.dias_diferenca));

        return NextResponse.json({
            success: true,
            date_brt: todayStr,
            count: alerts.length,
            alerts,
            // Compatibilidade com SplitOut(fieldToSplitOut: "data")
            data: alerts,
        });
    } catch (err) {
        console.error('Error in GET /api/n8n/loans:', err);
        return NextResponse.json({ error: 'Falha ao consultar empréstimos.' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    const authErr = requireN8nAuth(request);
    if (authErr) return authErr;

    try {
        const body = await request.json();

        // Suporta tanto o contrato V2 quanto o contrato legado (mes_id / loan_id / type: 'mes' | 'juros' | 'emprestimo')
        let targetId: string | null =
            body.mes_id || body.parcela_id || body.loan_id || body.emprestimo_id || body.id || null;

        const rawType = String(body.tipo || body.type || '').toLowerCase();
        let actionType: 'parcela' | 'total' =
            body.mes_id || body.parcela_id || rawType === 'mes' || rawType === 'juros' || rawType === 'parcela'
                ? 'parcela'
                : 'total';

        if (typeof body.comando === 'string' && body.comando.toLowerCase().startsWith('pago:')) {
            const parts = body.comando.split(':');
            targetId = parts[1]?.trim() || null;
            const cmdType = (parts[2] || '').trim().toLowerCase();
            if (cmdType === 'parcela' || cmdType === 'juros' || cmdType === 'mes') actionType = 'parcela';
            if (cmdType === 'total' || cmdType === 'emprestimo') actionType = 'total';
        }

        if (!targetId) {
            return NextResponse.json({ error: 'ID do empréstimo ou parcela ausente.' }, { status: 400 });
        }

        const now = getNowBRT();
        const paidIso = new Date().toISOString();

        if (actionType === 'parcela') {
            const { data: parcela, error } = await supabaseAdmin
                .from('emprestimo_meses')
                .update({ pago: true, pago_em: paidIso })
                .eq('id', targetId)
                .select('*, emprestimo:emprestimos(id, cliente_nome, tipo)')
                .single();

            if (error || !parcela) {
                return NextResponse.json({ error: 'Parcela não encontrada.' }, { status: 404 });
            }

            const empInfo = Array.isArray(parcela.emprestimo) ? parcela.emprestimo[0] : parcela.emprestimo;

            // Se for Cartão e todas as parcelas estiverem pagas, sinaliza no retorno
            let remainingPending = 0;
            if (parcela.emprestimo_id) {
                const { count } = await supabaseAdmin
                    .from('emprestimo_meses')
                    .select('id', { count: 'exact', head: true })
                    .eq('emprestimo_id', parcela.emprestimo_id)
                    .eq('pago', false);
                remainingPending = count ?? 0;
            }

            const extraMsg =
                empInfo?.tipo === 'cartao' && remainingPending === 0
                    ? '\n🎉 Última retirada concluída! Todas as parcelas do cartão foram pagas.'
                    : '';

            return NextResponse.json({
                success: true,
                tipo: 'parcela',
                id: parcela.id,
                emprestimo_id: parcela.emprestimo_id,
                cliente_nome: empInfo?.cliente_nome || '',
                mes_referencia: parcela.mes_referencia,
                valor: parcela.valor_juros,
                parcelas_pendentes_restantes: remainingPending,
                pago_em_brt: `${formatDateBR(now.dateStr)} ${now.timeStr}`,
                message: `✅ Parcela ${parcela.mes_referencia}${empInfo?.cliente_nome ? ` de *${empInfo.cliente_nome}*` : ''} (R$ ${Number(parcela.valor_juros).toFixed(2).replace('.', ',')}) marcada como PAGA.${extraMsg}`,
            });
        }

        const { data: loan, error } = await supabaseAdmin
            .from('emprestimos')
            .update({ status: 'pago', data_pagamento: paidIso })
            .eq('id', targetId)
            .select('*')
            .single();

        if (error || !loan) {
            return NextResponse.json({ error: 'Empréstimo não encontrado.' }, { status: 404 });
        }

        await supabaseAdmin
            .from('emprestimo_meses')
            .update({ pago: true, pago_em: paidIso })
            .eq('emprestimo_id', targetId)
            .eq('pago', false);

        return NextResponse.json({
            success: true,
            tipo: 'total',
            id: loan.id,
            cliente_nome: loan.cliente_nome,
            pago_em_brt: `${formatDateBR(now.dateStr)} ${now.timeStr}`,
            message: `✅ Empréstimo de *${loan.cliente_nome}* quitado e finalizado com sucesso!`,
        });
    } catch (err) {
        console.error('Error in POST /api/n8n/loans:', err);
        return NextResponse.json({ error: 'Falha ao confirmar pagamento de empréstimo.' }, { status: 500 });
    }
}
