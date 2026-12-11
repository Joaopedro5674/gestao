import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireN8nAuth, resolveAutomationUserId } from '@/lib/apiAuth';
import { evaluateCapitalPortfolio, resolveCurrentCdi } from '@/services/capitalService';
import { calcularLucroParcelaCartao } from '@/utils/loanEngine';
import { addMonthsYm, formatMonthYearBR, getBRTMonthBoundsISO, getNowBRT, toBRTYearMonth } from '@/utils/dateBrt';
import { formatBRL, roundMoney } from '@/utils/formatters';

interface MonthlyMetrics {
    month: string;
    month_label: string;
    imoveis_ativos_qtd: number;
    imoveis_pagos_qtd: number;
    imoveis_inadimplentes_qtd: number;
    receita_alugueis: number;
    gastos_casas: number;
    gastos_por_categoria: Record<string, number>;
    lucro_casas: number;
    cheques_quitados: number;
    juros_mensais: number;
    juros_antecipados: number;
    juros_quitados_unicos: number;
    lucro_juros: number;
    capital_retornado: number;
    capital_patrimonio_liquido: number;
    capital_lucro_acumulado: number;
    capital_rendimento_mes: number;
    lucro_total: number;
}

function normalizeExpenseCategory(raw?: string | null): string {
    const cleaned = String(raw || '').trim();
    if (!cleaned) return 'Manutenção';
    const lower = cleaned.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (lower === 'manutencao') return 'Manutenção';
    if (lower === 'condominio') return 'Condomínio';
    if (lower === 'iptu') return 'IPTU';
    if (lower === 'agua' || lower === 'agua/luz' || lower === 'luz') return 'Água/Luz';
    if (lower === 'reforma') return 'Reforma';
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

async function computeMonthMetrics(
    targetYm: string,
    userId: string | null,
    preloadedCdi: { rate: number; date: string; source: string }
): Promise<MonthlyMetrics> {
    const bounds = getBRTMonthBoundsISO(targetYm);
    const todayStr = getNowBRT().dateStr;
    // Evita projetar o Capital no futuro quando consultado para o mês em andamento
    const capitalEvalDate = bounds.endDate > todayStr ? todayStr : bounds.endDate;

    let propsQuery = supabaseAdmin.from('imoveis').select('id, valor_aluguel, dia_pagamento').eq('ativo', true);
    let rentQuery = supabaseAdmin
        .from('imoveis_pagamentos')
        .select('imovel_id, status, valor, imovel:imoveis(valor_aluguel, dia_pagamento)')
        .eq('mes_referencia', targetYm);
    let expQuery = supabaseAdmin
        .from('imoveis_gastos')
        .select('valor, categoria')
        .gte('mes_ref', bounds.startDate)
        .lte('mes_ref', bounds.endDate);
    let monthlyLoansQuery = supabaseAdmin
        .from('emprestimo_meses')
        .select('valor_juros, pago_em, mes_referencia, auto_quitado, emprestimo:emprestimos(tipo, valor_emprestado, cartao_valor_retirada, cartao_quantidade_meses, juros_total_contratado)')
        .eq('pago', true)
        .or(`and(pago_em.gte.${bounds.startIso},pago_em.lte.${bounds.endIso}),and(pago_em.is.null,mes_referencia.eq.${targetYm})`);
    let paidLoansQuery = supabaseAdmin
        .from('emprestimos')
        .select('id, valor_emprestado, juros_total_contratado, cobranca_mensal, juros_antecipados, tipo, data_pagamento')
        .eq('status', 'pago')
        .gte('data_pagamento', bounds.startIso)
        .lte('data_pagamento', bounds.endIso);
    let upfrontLoansQuery = supabaseAdmin
        .from('emprestimos')
        .select('juros_total_contratado, data_inicio, tipo')
        .eq('juros_antecipados', true)
        .gte('data_inicio', bounds.startDate)
        .lte('data_inicio', bounds.endDate);
    let amortsQuery = supabaseAdmin
        .from('emprestimo_amortizacoes')
        .select('emprestimo_id, valor_amortizado')
        .gte('data_amortizacao', bounds.startDate)
        .lte('data_amortizacao', bounds.endDate);

    if (userId) {
        propsQuery = propsQuery.eq('user_id', userId);
        rentQuery = rentQuery.eq('user_id', userId);
        expQuery = expQuery.eq('user_id', userId);
        monthlyLoansQuery = monthlyLoansQuery.eq('user_id', userId);
        paidLoansQuery = paidLoansQuery.eq('user_id', userId);
        upfrontLoansQuery = upfrontLoansQuery.eq('user_id', userId);
        amortsQuery = amortsQuery.eq('user_id', userId);
    }

    const [propsRes, rentRes, expRes, monthlyRes, paidLoansRes, upfrontRes, amortsRes, capitalCtx] = await Promise.all([
        propsQuery,
        rentQuery,
        expQuery,
        monthlyLoansQuery,
        paidLoansQuery,
        upfrontLoansQuery,
        amortsQuery,
        evaluateCapitalPortfolio({ userId, targetDate: capitalEvalDate, preloadedCdi }),
    ]);

    if (propsRes.error) throw propsRes.error;
    if (rentRes.error) throw rentRes.error;
    if (expRes.error) throw expRes.error;
    if (monthlyRes.error) throw monthlyRes.error;
    if (paidLoansRes.error) throw paidLoansRes.error;

    const activeProps = propsRes.data || [];
    const rentRows = rentRes.data || [];
    const paidRentRows = rentRows.filter((r) => r.status === 'pago');
    const [refY, refM] = targetYm.split('-').map(Number);
    // Conta como inadimplente apenas aluguel não pago cujo vencimento já passou (evita alarmar no dia 1 antes do dia de pagamento)
    const unpaidRentRows = rentRows.filter((r) => {
        if (r.status === 'pago') return false;
        const im = Array.isArray(r.imovel) ? r.imovel[0] : r.imovel;
        const dueDay = Math.min(28, Math.max(1, Number(im?.dia_pagamento || 10)));
        const dueStr = `${refY}-${String(refM).padStart(2, '0')}-${String(dueDay).padStart(2, '0')}`;
        return dueStr < todayStr;
    });

    const receitaAlugueis = roundMoney(
        paidRentRows.reduce((acc, row: { valor?: number | null; imovel?: { valor_aluguel?: number } | { valor_aluguel?: number }[] | null }) => {
            const im = Array.isArray(row.imovel) ? row.imovel[0] : row.imovel;
            const val = Number(row.valor) > 0 ? Number(row.valor) : Number(im?.valor_aluguel || 0);
            return acc + val;
        }, 0)
    );

    const gastosPorCategoria: Record<string, number> = {};
    let gastosCasas = 0;
    for (const row of expRes.data || []) {
        const val = Number(row.valor) || 0;
        const cat = normalizeExpenseCategory(row.categoria);
        gastosCasas += val;
        gastosPorCategoria[cat] = roundMoney((gastosPorCategoria[cat] || 0) + val);
    }
    gastosCasas = roundMoney(gastosCasas);
    const lucroCasas = roundMoney(receitaAlugueis - gastosCasas);

    // CORRIGIDO P0: separa lucro real vs retorno de principal nas parcelas de Cartão NIS
    // e ignora parcelas futuras marcadas auto_quitado=true (perdoadas em quitação antecipada)!
    let jurosMensais = 0;
    let capitalRetornadoCartao = 0;
    for (const row of monthlyRes.data || []) {
        if ((row as { auto_quitado?: boolean | null }).auto_quitado) continue;
        const ym = row.pago_em ? toBRTYearMonth(row.pago_em) : String(row.mes_referencia).slice(0, 7);
        if (ym !== targetYm) continue;
        const emp = Array.isArray(row.emprestimo) ? row.emprestimo[0] : row.emprestimo;
        if (emp?.tipo === 'cartao') {
            const split = calcularLucroParcelaCartao(emp, Number(row.valor_juros) || 0);
            jurosMensais += split.lucro;
            capitalRetornadoCartao += split.principalRetornado;
        } else {
            jurosMensais += Number(row.valor_juros) || 0;
        }
    }
    jurosMensais = roundMoney(jurosMensais);

    // Juros antecipados (retidos na origem no mês de data_inicio)
    const jurosAntecipados = upfrontRes.error
        ? 0
        : roundMoney(
              (upfrontRes.data || [])
                  .filter((l) => l.tipo !== 'cartao')
                  .reduce((acc, l) => acc + (Number(l.juros_total_contratado) || 0), 0)
          );

    // Amortizações parciais de principal recebidas no mês
    const capitalAmortizado = amortsRes.error
        ? 0
        : roundMoney((amortsRes.data || []).reduce((acc, a) => acc + (Number(a.valor_amortizado) || 0), 0));

    // Evita dupla contagem de capital_retornado: desconta amortizações anteriores já abatidas dos contratos quitados
    const paidLoansList = paidLoansRes.data || [];
    const paidLoanIds = paidLoansList.filter((l) => l.tipo !== 'cartao' && l.id).map((l) => l.id as string);
    const totalAmortByPaidLoan = new Map<string, number>();
    if (paidLoanIds.length > 0) {
        const { data: priorAmorts } = await supabaseAdmin
            .from('emprestimo_amortizacoes')
            .select('emprestimo_id, valor_amortizado')
            .in('emprestimo_id', paidLoanIds);
        for (const a of priorAmorts || []) {
            totalAmortByPaidLoan.set(
                a.emprestimo_id,
                (totalAmortByPaidLoan.get(a.emprestimo_id) || 0) + (Number(a.valor_amortizado) || 0)
            );
        }
    }

    let jurosQuitadosUnicos = 0;
    let capitalRetornadoQuitacoes = 0;
    for (const loan of paidLoansList) {
        if (loan.tipo !== 'cartao') {
            const alreadyAmortized = loan.id ? totalAmortByPaidLoan.get(loan.id) || 0 : 0;
            capitalRetornadoQuitacoes += Math.max(0, roundMoney((Number(loan.valor_emprestado) || 0) - alreadyAmortized));
            if (!loan.cobranca_mensal && !loan.juros_antecipados) {
                jurosQuitadosUnicos += Number(loan.juros_total_contratado) || 0;
            }
        }
    }
    jurosQuitadosUnicos = roundMoney(jurosQuitadosUnicos);
    const capitalRetornado = roundMoney(capitalRetornadoQuitacoes + capitalRetornadoCartao + capitalAmortizado);

    const lucroJuros = roundMoney(jurosMensais + jurosQuitadosUnicos + jurosAntecipados);
    const lucroTotal = roundMoney(lucroCasas + lucroJuros);

    return {
        month: targetYm,
        month_label: formatMonthYearBR(targetYm),
        imoveis_ativos_qtd: activeProps.length,
        imoveis_pagos_qtd: paidRentRows.length,
        imoveis_inadimplentes_qtd: unpaidRentRows.length,
        receita_alugueis: receitaAlugueis,
        gastos_casas: gastosCasas,
        gastos_por_categoria: gastosPorCategoria,
        lucro_casas: lucroCasas,
        cheques_quitados: paidLoansList.length,
        juros_mensais: jurosMensais,
        juros_antecipados: jurosAntecipados,
        juros_quitados_unicos: jurosQuitadosUnicos,
        lucro_juros: lucroJuros,
        capital_retornado: capitalRetornado,
        capital_patrimonio_liquido: capitalCtx.summary.total_net_balance,
        capital_lucro_acumulado: capitalCtx.summary.total_accumulated_yield_net,
        capital_rendimento_mes: capitalCtx.summary.total_monthly_yield_net,
        lucro_total: lucroTotal,
    };
}

function pctChange(current: number, previous: number): number | null {
    if (previous === 0) return current === 0 ? 0 : null;
    return roundMoney(((current - previous) / Math.abs(previous)) * 100);
}

export async function GET(request: Request) {
    const authErr = requireN8nAuth(request);
    if (authErr) return authErr;

    try {
        const { searchParams } = new URL(request.url);
        const now = getNowBRT();
        const monthParam = searchParams.get('month');
        const targetYm =
            monthParam && /^\d{4}-\d{2}$/.test(monthParam)
                ? monthParam
                : addMonthsYm(now.yearMonth, -1);
        const prevYm = addMonthsYm(targetYm, -1);
        const userId = resolveAutomationUserId(request);

        // 1 única consulta de CDI compartilhada entre os 2 meses
        const cdiInfo = await resolveCurrentCdi();

        const [cur, prev] = await Promise.all([
            computeMonthMetrics(targetYm, userId, cdiInfo),
            computeMonthMetrics(prevYm, userId, cdiInfo),
        ]);

        const comparativo = {
            mes_anterior: prevYm,
            mes_anterior_label: prev.month_label,
            lucro_total_anterior: prev.lucro_total,
            lucro_total_diff: roundMoney(cur.lucro_total - prev.lucro_total),
            lucro_total_pct: pctChange(cur.lucro_total, prev.lucro_total),
            lucro_casas_pct: pctChange(cur.lucro_casas, prev.lucro_casas),
            lucro_juros_pct: pctChange(cur.lucro_juros, prev.lucro_juros),
            gastos_casas_pct: pctChange(cur.gastos_casas, prev.gastos_casas),
            capital_evolucao: roundMoney(cur.capital_patrimonio_liquido - prev.capital_patrimonio_liquido),
        };

        const momTag =
            comparativo.lucro_total_pct !== null
                ? ` (${comparativo.lucro_total_pct >= 0 ? '+' : ''}${comparativo.lucro_total_pct.toFixed(1).replace('.', ',')}% vs ${prev.month_label.split(' ')[0]})`
                : '';

        const catLines = Object.entries(cur.gastos_por_categoria)
            .sort((a, b) => b[1] - a[1])
            .map(([cat, val]) => `   • ${cat}: ${formatBRL(val)}`)
            .join('\n');

        const whatsappMessage = [
            `📊 *FECHAMENTO MENSAL — ${cur.month_label.toUpperCase()}*`,
            ``,
            `🏠 *IMÓVEIS (${cur.imoveis_pagos_qtd}/${cur.imoveis_ativos_qtd} pagos)*`,
            `• Recebido: ${formatBRL(cur.receita_alugueis)}`,
            `• Gastos: -${formatBRL(cur.gastos_casas)}`,
            catLines || null,
            `• *Lucro Líquido Casas:* ${formatBRL(cur.lucro_casas)}`,
            cur.imoveis_inadimplentes_qtd > 0 ? `• ⚠️ Pendentes/Atrasados: ${cur.imoveis_inadimplentes_qtd}` : null,
            ``,
            `💸 *EMPRÉSTIMOS & CARTÃO NIS*`,
            `• Contratos Quitados: ${cur.cheques_quitados}`,
            `• Capital Retornado (Quitações + Abatimentos): ${formatBRL(cur.capital_retornado)}`,
            `• Juros Mensais / Lucro NIS: ${formatBRL(cur.juros_mensais)}`,
            cur.juros_antecipados > 0 ? `• Juros Antecipados (Retidos na Hora): ${formatBRL(cur.juros_antecipados)}` : null,
            `• Juros Quitação Única: ${formatBRL(cur.juros_quitados_unicos)}`,
            `• *Lucro Real de Juros:* ${formatBRL(cur.lucro_juros)}`,
            ``,
            `🏦 *CAPITAL (RENDA FIXA CDI)*`,
            `• Patrimônio Líquido: *${formatBRL(cur.capital_patrimonio_liquido)}*`,
            `• Rendimento Líquido do Mês: ${formatBRL(cur.capital_rendimento_mes, { showSign: true })}`,
            `• Evolução Patrimonial vs Mês Ant.: ${formatBRL(comparativo.capital_evolucao, { showSign: true })}`,
            ``,
            `💎 *LUCRO OPERACIONAL DO MÊS:* *${formatBRL(cur.lucro_total)}*${momTag}`,
        ]
            .filter(Boolean)
            .join('\n');

        const csvRows = [
            { Categoria: 'Imóveis', Indicador: 'Aluguéis Recebidos', Valor_Atual: cur.receita_alugueis, Valor_Mes_Anterior: prev.receita_alugueis },
            { Categoria: 'Imóveis', Indicador: 'Gastos Manutenção/Taxas', Valor_Atual: -cur.gastos_casas, Valor_Mes_Anterior: -prev.gastos_casas },
            { Categoria: 'Imóveis', Indicador: 'Lucro Líquido Imóveis', Valor_Atual: cur.lucro_casas, Valor_Mes_Anterior: prev.lucro_casas },
            { Categoria: 'Empréstimos', Indicador: 'Juros Mensais / Lucro NIS', Valor_Atual: cur.juros_mensais, Valor_Mes_Anterior: prev.juros_mensais },
            { Categoria: 'Empréstimos', Indicador: 'Juros Antecipados', Valor_Atual: cur.juros_antecipados, Valor_Mes_Anterior: prev.juros_antecipados },
            { Categoria: 'Empréstimos', Indicador: 'Juros Quitação Única', Valor_Atual: cur.juros_quitados_unicos, Valor_Mes_Anterior: prev.juros_quitados_unicos },
            { Categoria: 'Empréstimos', Indicador: 'Capital Retornado', Valor_Atual: cur.capital_retornado, Valor_Mes_Anterior: prev.capital_retornado },
            { Categoria: 'Capital CDI', Indicador: 'Rendimento Líquido do Mês', Valor_Atual: cur.capital_rendimento_mes, Valor_Mes_Anterior: prev.capital_rendimento_mes },
            { Categoria: 'Capital CDI', Indicador: 'Patrimônio Líquido Final', Valor_Atual: cur.capital_patrimonio_liquido, Valor_Mes_Anterior: prev.capital_patrimonio_liquido },
            { Categoria: 'Consolidado', Indicador: 'Lucro Operacional Total', Valor_Atual: cur.lucro_total, Valor_Mes_Anterior: prev.lucro_total },
        ];

        return NextResponse.json({
            success: true,
            mes: cur.month_label,
            ...cur,
            comparativo_mes_anterior: comparativo,
            dados: {
                alugueis_recebidos: cur.receita_alugueis,
                gastos_casas: cur.gastos_casas,
                lucro_casas: cur.lucro_casas,
                cheques_quitados: cur.cheques_quitados,
                capital_retornado: cur.capital_retornado,
                juros_mensais_pagos: cur.juros_mensais,
                juros_antecipados: cur.juros_antecipados,
                juros_finais_pagos: cur.juros_quitados_unicos,
                lucro_juros: cur.lucro_juros,
                lucro_total: cur.lucro_total,
                capital_patrimonio_liquido: cur.capital_patrimonio_liquido,
                capital_rendimento_mes: cur.capital_rendimento_mes,
            },
            formatado: {
                alugueis_recebidos: formatBRL(cur.receita_alugueis),
                gastos_casas: formatBRL(cur.gastos_casas),
                lucro_casas: formatBRL(cur.lucro_casas),
                capital_retornado: formatBRL(cur.capital_retornado),
                juros_mensais_pagos: formatBRL(cur.juros_mensais),
                juros_finais_pagos: formatBRL(cur.juros_quitados_unicos),
                lucro_juros: formatBRL(cur.lucro_juros),
                lucro_total: formatBRL(cur.lucro_total),
                capital_patrimonio_liquido: formatBRL(cur.capital_patrimonio_liquido),
            },
            csv_rows: csvRows,
            message: whatsappMessage,
        });
    } catch (err) {
        console.error('Error in GET /api/n8n/reports/monthly:', err);
        return NextResponse.json({ error: 'Falha ao gerar fechamento mensal.' }, { status: 500 });
    }
}
