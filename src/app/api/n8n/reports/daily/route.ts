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

        const alertasIr = s.lots
            .filter(
                (l) =>
                    l.days_until_next_ir_drop !== null &&
                    l.days_until_next_ir_drop !== undefined &&
                    l.days_until_next_ir_drop > 0 &&
                    l.days_until_next_ir_drop <= 7
            )
            .map((l) => ({
                lot_id: l.lot_id,
                bank_name: l.bank_name,
                product_name: l.product_name,
                deposit_date: l.deposit_date,
                ir_rate_pct: l.ir_rate_pct,
                next_ir_rate_pct: l.next_ir_rate_pct,
                days_until_next_ir_drop: l.days_until_next_ir_drop,
                current_ir_pct: l.ir_rate_pct,
                next_ir_pct: l.next_ir_rate_pct,
                days_until_drop: l.days_until_next_ir_drop,
                net_balance: l.net_balance,
            }));

        const alertasVencimento = s.lots
            .filter(
                (l) =>
                    l.days_until_maturity !== null &&
                    l.days_until_maturity !== undefined &&
                    l.days_until_maturity <= 15
            )
            .sort((a, b) => (a.days_until_maturity ?? 999) - (b.days_until_maturity ?? 999))
            .map((l) => ({
                lot_id: l.lot_id,
                bank_name: l.bank_name,
                product_name: l.product_name,
                deposit_date: l.deposit_date,
                maturity_date: l.maturity_date,
                maturity_date_br: l.maturity_date ? formatDateBR(l.maturity_date) : '',
                days_until_maturity: l.days_until_maturity,
                net_balance: l.net_balance,
                ir_amount: l.ir_amount,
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

        const irLines =
            alertasIr.length > 0
                ? `\n📉 *Queda de Faixa IR em Breve:*\n` +
                  alertasIr
                      .map(
                          (a) =>
                              `• ${a.bank_name} (${a.product_name}): ${a.current_ir_pct}% → ${a.next_ir_pct}% em ${a.days_until_drop}d`
                      )
                      .join('\n')
                : '';

        const maturityLines =
            alertasVencimento.length > 0
                ? `\n📆 *Vencimentos de RDB/CDB (Reaplicação):*\n` +
                  alertasVencimento
                      .map((a) =>
                          (a.days_until_maturity ?? 0) <= 0
                              ? `• ⚠️ ${a.bank_name} (${a.product_name}): venceu em ${a.maturity_date_br} (${formatBRL(a.net_balance)} líq.)`
                              : `• ${a.bank_name} (${a.product_name}): vence em ${a.days_until_maturity}d (${a.maturity_date_br} · ${formatBRL(a.net_balance)})`
                      )
                      .join('\n')
                : '';

        const whatsappMessage = [
            `📊 *Resumo Diário de Capital — ${formatDateBR(todayStr)}*`,
            `CDI BCB: ${s.cdi_annual_rate.toFixed(2).replace('.', ',')}% a.a.${s.weighted_cdi_pct ? ` · Carteira: ${s.weighted_cdi_pct.toFixed(1).replace('.', ',')}% CDI` : ''}`,
            ``,
            `💰 *Patrimônio Líquido:* ${formatBRL(s.total_net_balance)}`,
            `📈 *Rendimento Hoje (Líq.):* ${formatBRL(s.total_daily_yield_net, { showSign: true })}`,
            `🗓️ *Rendimento do Mês (Líq.):* ${formatBRL(s.total_monthly_yield_net, { showSign: true })}`,
            `🏆 *Lucro Acumulado (Líq.):* ${formatBRL(s.total_accumulated_yield_net, { showSign: true })}`,
            `🏛️ *IOF / IR Provisório:* ${formatBRL(s.total_iof_provisioned)} / ${formatBRL(s.total_ir_provisioned)}`,
            bankLines ? `\n🏦 *Por Instituição:*\n${bankLines}` : '',
            iofLines,
            irLines,
            maturityLines,
        ]
            .filter(Boolean)
            .join('\n');

        return NextResponse.json({
            success: true,
            date: todayStr,
            date_br: formatDateBR(todayStr),
            cdi_annual_rate: s.cdi_annual_rate,
            weighted_cdi_pct: s.weighted_cdi_pct ?? 100,
            total_principal: s.total_principal,
            total_net_balance: s.total_net_balance,
            total_gross_balance: s.total_gross_balance,
            total_daily_yield_net: s.total_daily_yield_net,
            total_accumulated_yield_net: s.total_accumulated_yield_net,
            total_monthly_yield_net: s.total_monthly_yield_net,
            total_iof_provisioned: s.total_iof_provisioned,
            total_ir_provisioned: s.total_ir_provisioned,
            banks: s.banks,
            alertas_iof: alertasIof,
            alertas_ir: alertasIr,
            alertas_vencimento: alertasVencimento,
            message: whatsappMessage,
        });
    } catch (err) {
        console.error('Error in GET /api/n8n/reports/daily:', err);
        return NextResponse.json({ error: 'Falha ao gerar relatório diário.' }, { status: 500 });
    }
}
