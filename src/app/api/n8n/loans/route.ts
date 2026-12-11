import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireN8nAuth, resolveAutomationUserId } from '@/lib/apiAuth';
import { calcularFinanceiroComum, calcularVencimentoParcela } from '@/utils/loanEngine';
import { diffCalendarDays, formatDateBR, formatLocalDateISO, getNowBRT } from '@/utils/dateBrt';
import { roundMoney } from '@/utils/formatters';
import type { Emprestimo, EmprestimoAmortizacao, EmprestimoMes } from '@/types';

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

        const [loansRes, nisRes] = await Promise.all([
            loansQuery,
            supabaseAdmin.from('calendario_nis').select('final_nis, dia_pagamento'),
        ]);

        if (loansRes.error) throw loansRes.error;

        const loans = (loansRes.data || []) as Emprestimo[];
        const activeLoanIds = loans.map((l) => l.id);

        let allMonths: EmprestimoMes[] = [];
        let allAmorts: EmprestimoAmortizacao[] = [];

        if (activeLoanIds.length > 0) {
            const [mesesRes, amortsRes] = await Promise.all([
                supabaseAdmin
                    .from('emprestimo_meses')
                    .select('*')
                    .in('emprestimo_id', activeLoanIds)
                    .order('mes_referencia', { ascending: true }),
                supabaseAdmin
                    .from('emprestimo_amortizacoes')
                    .select('*')
                    .in('emprestimo_id', activeLoanIds)
                    .order('data_amortizacao', { ascending: true }),
            ]);
            if (mesesRes.error) throw mesesRes.error;
            allMonths = (mesesRes.data || []) as EmprestimoMes[];
            if (!amortsRes.error && amortsRes.data) {
                allAmorts = amortsRes.data as EmprestimoAmortizacao[];
            }
        }

        const nisCalendar: Record<number, number> = {};
        for (const row of nisRes.data || []) {
            nisCalendar[Number(row.final_nis)] = Number(row.dia_pagamento);
        }

        const loansMap = new Map(loans.map((l) => [l.id, l]));
        const monthsByLoan = new Map<string, EmprestimoMes[]>();
        for (const m of allMonths) {
            const list = monthsByLoan.get(m.emprestimo_id) || [];
            list.push(m);
            monthsByLoan.set(m.emprestimo_id, list);
        }
        // Pré-ordena uma única vez por empréstimo
        for (const list of monthsByLoan.values()) {
            list.sort((a, b) => (a.data_vencimento || a.mes_referencia).localeCompare(b.data_vencimento || b.mes_referencia));
        }

        const amortsByLoan = new Map<string, EmprestimoAmortizacao[]>();
        for (const a of allAmorts) {
            const list = amortsByLoan.get(a.emprestimo_id) || [];
            list.push(a);
            amortsByLoan.set(a.emprestimo_id, list);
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

            const siblings = monthsByLoan.get(emp.id) || [];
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

        // 2. Vencimento final (Empréstimo Comum — respeitando juros antecipados e amortizações parciais!)
        for (const emp of loans) {
            if (emp.tipo === 'cartao' || !emp.data_fim) continue;

            const dueDateStr = emp.data_fim.slice(0, 10);
            const { type, diff } = classify(dueDateStr);

            if (!type) continue;
            if (statusFilter !== 'all' && statusFilter !== type) continue;

            const amorts = amortsByLoan.get(emp.id) || [];
            const totalAmort = roundMoney(amorts.reduce((acc, a) => acc + (Number(a.valor_amortizado) || 0), 0));
            const saldoPrincipal = roundMoney(Math.max(0, Number(emp.valor_emprestado || 0) - totalAmort));

            let valorFinal: number;
            if (emp.juros_antecipados || emp.cobranca_mensal) {
                valorFinal = saldoPrincipal;
            } else if (amorts.length > 0) {
                const recalc = calcularFinanceiroComum(
                    Number(emp.valor_emprestado || 0),
                    Number(emp.juros_mensal || 0),
                    emp.data_inicio,
                    emp.data_fim,
                    { amortizacoes: amorts }
                );
                valorFinal = roundMoney(saldoPrincipal + recalc.totalInterest);
            } else {
                valorFinal = roundMoney(saldoPrincipal + Number(emp.juros_total_contratado || 0));
            }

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
                tipo_emprestimo: emp.cobranca_mensal ? 'comum_mensal' : emp.juros_antecipados ? 'comum_antecipado' : 'comum',
                modalidade: emp.cobranca_mensal ? 'comum_mensal' : emp.juros_antecipados ? 'comum_antecipado' : 'comum',
                cliente_nome: emp.cliente_nome,
                telefone: emp.telefone || '',
                valor_emprestado: roundMoney(Number(emp.valor_emprestado) || 0),
                saldo_devedor_atual: saldoPrincipal,
                juros_antecipados: Boolean(emp.juros_antecipados),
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

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let body: Record<string, any>;
    try {
        body = (await request.json()) || {};
    } catch {
        return NextResponse.json({ error: 'JSON inválido no corpo da requisição.' }, { status: 400 });
    }

    try {
        const userId = resolveAutomationUserId(request);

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
            let findQ = supabaseAdmin
                .from('emprestimo_meses')
                .select('*, emprestimo:emprestimos(id, cliente_nome, tipo, user_id)')
                .eq('id', targetId);
            if (userId) findQ = findQ.eq('user_id', userId);
            const { data: existingParcel, error: findErr } = await findQ.maybeSingle();

            if (findErr || !existingParcel) {
                return NextResponse.json({ error: 'Parcela não encontrada.' }, { status: 404 });
            }

            const empInfo = Array.isArray(existingParcel.emprestimo)
                ? existingParcel.emprestimo[0]
                : existingParcel.emprestimo;

            // Idempotência: se já estava paga, não sobrescreve `pago_em`!
            if (existingParcel.pago) {
                return NextResponse.json({
                    success: true,
                    already_paid: true,
                    tipo: 'parcela',
                    id: existingParcel.id,
                    emprestimo_id: existingParcel.emprestimo_id,
                    cliente_nome: empInfo?.cliente_nome || '',
                    message: `ℹ️ Parcela ${existingParcel.mes_referencia}${empInfo?.cliente_nome ? ` de *${empInfo.cliente_nome}*` : ''} já estava registrada como PAGA.`,
                });
            }

            const { error: updErr } = await supabaseAdmin
                .from('emprestimo_meses')
                .update({ pago: true, pago_em: paidIso })
                .eq('id', targetId);

            if (updErr) throw updErr;

            let remainingPending = 0;
            if (existingParcel.emprestimo_id) {
                const { count } = await supabaseAdmin
                    .from('emprestimo_meses')
                    .select('id', { count: 'exact', head: true })
                    .eq('emprestimo_id', existingParcel.emprestimo_id)
                    .eq('pago', false);
                remainingPending = count ?? 0;
            }

            // CORRIGIDO P1: se for Cartão NIS e esta foi a última retirada, quita automaticamente o contrato!
            let extraMsg = '';
            if (empInfo?.tipo === 'cartao' && remainingPending === 0 && existingParcel.emprestimo_id) {
                await supabaseAdmin
                    .from('emprestimos')
                    .update({ status: 'pago', data_pagamento: paidIso })
                    .eq('id', existingParcel.emprestimo_id);
                extraMsg = '\n🎉 Última retirada concluída! Contrato de Cartão NIS finalizado automaticamente.';
            }

            return NextResponse.json({
                success: true,
                already_paid: false,
                tipo: 'parcela',
                id: existingParcel.id,
                emprestimo_id: existingParcel.emprestimo_id,
                cliente_nome: empInfo?.cliente_nome || '',
                mes_referencia: existingParcel.mes_referencia,
                valor: existingParcel.valor_juros,
                parcelas_pendentes_restantes: remainingPending,
                pago_em_brt: `${formatDateBR(now.dateStr)} ${now.timeStr}`,
                message: `✅ Parcela ${existingParcel.mes_referencia}${empInfo?.cliente_nome ? ` de *${empInfo.cliente_nome}*` : ''} (R$ ${Number(existingParcel.valor_juros).toFixed(2).replace('.', ',')}) marcada como PAGA.${extraMsg}`,
            });
        }

        let loanFindQ = supabaseAdmin.from('emprestimos').select('*').eq('id', targetId);
        if (userId) loanFindQ = loanFindQ.eq('user_id', userId);
        const { data: existingLoan, error: loanFindErr } = await loanFindQ.maybeSingle();

        if (loanFindErr || !existingLoan) {
            return NextResponse.json({ error: 'Empréstimo não encontrado.' }, { status: 404 });
        }

        if (existingLoan.status === 'pago') {
            return NextResponse.json({
                success: true,
                already_paid: true,
                tipo: 'total',
                id: existingLoan.id,
                cliente_nome: existingLoan.cliente_nome,
                message: `ℹ️ Empréstimo de *${existingLoan.cliente_nome}* já estava quitado.`,
            });
        }

        const { error: loanUpdErr } = await supabaseAdmin
            .from('emprestimos')
            .update({ status: 'pago', data_pagamento: paidIso })
            .eq('id', targetId);

        if (loanUpdErr) throw loanUpdErr;

        // Tenta gravar auto_quitado = true (com fallback se coluna ainda não migrada)
        const { error: autoErr } = await supabaseAdmin
            .from('emprestimo_meses')
            .update({ pago: true, pago_em: paidIso, auto_quitado: true })
            .eq('emprestimo_id', targetId)
            .eq('pago', false);

        if (autoErr && /auto_quitado/i.test(autoErr.message)) {
            await supabaseAdmin
                .from('emprestimo_meses')
                .update({ pago: true, pago_em: paidIso })
                .eq('emprestimo_id', targetId)
                .eq('pago', false);
        }

        return NextResponse.json({
            success: true,
            already_paid: false,
            tipo: 'total',
            id: existingLoan.id,
            cliente_nome: existingLoan.cliente_nome,
            pago_em_brt: `${formatDateBR(now.dateStr)} ${now.timeStr}`,
            message: `✅ Empréstimo de *${existingLoan.cliente_nome}* quitado e finalizado com sucesso!`,
        });
    } catch (err) {
        console.error('Error in POST /api/n8n/loans:', err);
        return NextResponse.json({ error: 'Falha ao confirmar pagamento de empréstimo.' }, { status: 500 });
    }
}
