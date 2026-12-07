import { NextResponse } from 'next/server';
import { requireN8nAuth, resolveAutomationUserId } from '@/lib/apiAuth';
import { evaluateCapitalPortfolio } from '@/services/capitalService';
import { formatDateBR, getTodayBRT } from '@/utils/dateBrt';
import { formatBRL } from '@/utils/formatters';

export async function GET(request: Request) {
    const authErr = requireN8nAuth(request);
    if (authErr) return authErr;

    try {
        const userId = resolveAutomationUserId(request);
        const todayStr = getTodayBRT();
        const ctx = await evaluateCapitalPortfolio({ userId, targetDate: todayStr });
        const s = ctx.summary;

        // Lotes que zeram IOF nos próximos 5 dias
        const alertasIof = s.lots
            .filter((l) => !l.iof_exempt && l.days_until_iof_free > 0 && l.days_until_iof_free <= 5)
            .map((l) => ({
                lot_id: l.lot_id,
                bank_name: l.bank_name,
                product_name: l.product_name,
                deposit_date: l.deposit_date,
                iof_rate_pct: l.iof_rate_pct,
                days_until_iof_free: l.days_until_iof_free,
                net_balance: l.net_balance,
            }));

        const bankLines = s.banks
            .filter((b) => b.lot_count > 0)
            .map(
                (b) =>
                    `• ${b.name}: ${formatBRL(b.net_balance)} (Hoje: ${formatBRL(b.daily_yield_net, { showSign: true })})`
            )
            .join('\n');

        const iofLines =
            alertasIof.length > 0
                ? `\n🔔 *IOF Zerando em Breve:*\n` +
                  alertasIof
                      .map((a) => `• ${a.bank_name} (${a.product_name}): zera em ${a.days_until_iof_free}d`)
                      .join('\n')
                : '';

        const whatsappMessage = [
            `📊 *Resumo Diário de Capital — ${formatDateBR(todayStr)}*`,
            `CDI BCB: ${s.cdi_annual_rate.toFixed(2).replace('.', ',')}% a.a.`,
            ``,
            `💰 *Patrimônio Líquido:* ${formatBRL(s.total_net_balance)}`,
            `📈 *Rendimento Hoje (Líq.):* ${formatBRL(s.total_daily_yield_net, { showSign: true })}`,
            `🏆 *Lucro Acumulado (Líq.):* ${formatBRL(s.total_accumulated_yield_net, { showSign: true })}`,
            `🏛️ *IOF / IR Provisório:* ${formatBRL(s.total_iof_provisioned)} / ${formatBRL(s.total_ir_provisioned)}`,
            bankLines ? `\n🏦 *Por Instituição:*\n${bankLines}` : '',
            iofLines,
        ]
            .filter(Boolean)
            .join('\n');

        return NextResponse.json({
            success: true,
            date: todayStr,
            date_br: formatDateBR(todayStr),
            cdi_annual_rate: s.cdi_annual_rate,
            total_principal: s.total_principal,
            total_net_balance: s.total_net_balance,
            total_gross_balance: s.total_gross_balance,
            total_daily_yield_net: s.total_daily_yield_net,
            total_accumulated_yield_net: s.total_accumulated_yield_net,
            total_monthly_yield_net: s.total_accumulated_yield_net,
            total_iof_provisioned: s.total_iof_provisioned,
            total_ir_provisioned: s.total_ir_provisioned,
            banks: s.banks,
            alertas_iof: alertasIof,
            message: whatsappMessage,
        });
    } catch (err) {
        console.error('Error in GET /api/n8n/reports/daily:', err);
        return NextResponse.json({ error: 'Falha ao gerar relatório diário.' }, { status: 500 });
    }
}
