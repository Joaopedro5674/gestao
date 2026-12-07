import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireAuthenticatedUser } from '@/lib/apiAuth';
import { TaxEngine } from '@/engine/taxEngine';
import { getTodayBRT } from '@/utils/dateBrt';
import type { TaxRulesConfig } from '@/engine/types';

export async function GET(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const [banksRes, productsRes, versionsRes, taxRes] = await Promise.all([
            supabaseAdmin.from('banks').select('*').eq('active', true).order('name'),
            supabaseAdmin.from('products').select('*').eq('active', true).order('name'),
            supabaseAdmin.from('product_rule_versions').select('*').order('version_number', { ascending: false }),
            supabaseAdmin.from('tax_rules_config').select('*'),
        ]);

        if (banksRes.error) throw banksRes.error;
        if (productsRes.error) throw productsRes.error;
        if (versionsRes.error) throw versionsRes.error;

        const banks = banksRes.data || [];
        const products = productsRes.data || [];
        const versions = versionsRes.data || [];
        const taxConfigs = (taxRes.data || []) as TaxRulesConfig[];

        const banksMap = new Map(banks.map((b) => [b.id, b]));
        const productsMap = new Map(products.map((p) => [p.id, p]));
        const taxMap = new Map(taxConfigs.map((t) => [t.id, t]));

        const rules = versions
            .filter((v) => productsMap.has(v.product_id))
            .map((v) => {
                const product = productsMap.get(v.product_id)!;
                const bank = banksMap.get(product.bank_id);
                const taxConfig = taxMap.get(v.tax_rule_id);
                return {
                    ...v,
                    product,
                    bank,
                    tax_rules_config: taxConfig || null,
                    tax_regime: TaxEngine.resolveTaxRegime(taxConfig),
                };
            });

        return NextResponse.json({
            banks,
            products,
            rules,
            tax_configs: taxConfigs,
        });
    } catch (err) {
        console.error('Error in GET /api/capital/rules:', err);
        return NextResponse.json({ error: 'Falha ao carregar regras e produtos.' }, { status: 500 });
    }
}

async function resolveTaxRuleId(regime: string): Promise<string | null> {
    const { data: configs } = await supabaseAdmin.from('tax_rules_config').select('*');
    const list = (configs || []) as TaxRulesConfig[];

    const normalized = String(regime || 'STANDARD').toUpperCase();
    for (const cfg of list) {
        if (TaxEngine.resolveTaxRegime(cfg) === normalized) {
            return cfg.id;
        }
    }

    // Cria a configuração de imposto se ainda não existir no catálogo
    const newCode =
        normalized === 'EXEMPT'
            ? 'RF_ISENTO'
            : normalized === 'NO_IOF'
                ? 'RF_NO_IOF'
                : 'RF_PADRAO';
    const newName =
        normalized === 'EXEMPT'
            ? 'Isento (LCI / LCA)'
            : normalized === 'NO_IOF'
                ? 'Isento de IOF (IR Regressivo)'
                : 'Renda Fixa Padrão (IOF + IR)';

    const { data: created } = await supabaseAdmin
        .from('tax_rules_config')
        .insert({
            code: newCode,
            name: newName,
            is_exempt: normalized === 'EXEMPT',
            iof_table_json: normalized === 'STANDARD' ? { 1: 96, 30: 0 } : {},
            ir_table_json: normalized === 'EXEMPT' ? {} : { 180: 22.5, 360: 20, 720: 17.5, 99999: 15 },
        })
        .select('id')
        .single();

    return created?.id || list[0]?.id || null;
}

export async function POST(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const body = await request.json();
        const bankId = String(body.bank_id || '').trim();
        const productName = String(body.product_name || body.name || '').trim();
        const indexerPercentage = Number(body.indexer_percentage ?? body.cdi_multiplier ?? 100);
        const tierCapLimit = body.tier_cap_limit ? Number(body.tier_cap_limit) : null;
        const tierSecondaryPercentage = body.tier_secondary_percentage
            ? Number(body.tier_secondary_percentage)
            : null;
        const taxRegime = String(body.tax_regime || 'STANDARD').toUpperCase();

        if (!bankId || !productName) {
            return NextResponse.json({ error: 'Banco e nome do produto são obrigatórios.' }, { status: 400 });
        }
        if (!Number.isFinite(indexerPercentage) || indexerPercentage <= 0 || indexerPercentage > 500) {
            return NextResponse.json({ error: 'Percentual do CDI inválido.' }, { status: 400 });
        }

        const productCode = `${productName
            .toUpperCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^A-Z0-9]+/g, '_')
            .slice(0, 20)}_${Date.now().toString().slice(-4)}`;

        const { data: product, error: prodErr } = await supabaseAdmin
            .from('products')
            .insert({
                bank_id: bankId,
                name: productName,
                product_code: productCode,
                active: true,
            })
            .select()
            .single();

        if (prodErr) throw prodErr;

        const taxRuleId = await resolveTaxRuleId(taxRegime);

        const { data: ruleVersion, error: ruleErr } = await supabaseAdmin
            .from('product_rule_versions')
            .insert({
                product_id: product.id,
                version_number: 1,
                valid_from: getTodayBRT(),
                indexer_code: 'CDI',
                indexer_percentage: indexerPercentage,
                day_count_convention: 'BUSINESS_252',
                tax_rule_id: taxRuleId,
                allows_partial_withdrawals: true,
                rounding_mode: 'HALF_EVEN',
                tier_cap_limit: tierCapLimit && tierCapLimit > 0 ? tierCapLimit : null,
                tier_secondary_percentage:
                    tierCapLimit && tierCapLimit > 0 ? (tierSecondaryPercentage || 100) : null,
            })
            .select()
            .single();

        if (ruleErr) throw ruleErr;

        return NextResponse.json({ product, rule: ruleVersion }, { status: 201 });
    } catch (err) {
        console.error('Error in POST /api/capital/rules:', err);
        return NextResponse.json({ error: 'Falha ao cadastrar produto/regra.' }, { status: 500 });
    }
}

export async function DELETE(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const { searchParams } = new URL(request.url);
        const productId = searchParams.get('product_id');
        const ruleId = searchParams.get('id');

        const targetProductId = productId || (ruleId
            ? (await supabaseAdmin.from('product_rule_versions').select('product_id').eq('id', ruleId).maybeSingle()).data?.product_id
            : null);

        if (!targetProductId) {
            return NextResponse.json({ error: 'ID do produto ou regra ausente.' }, { status: 400 });
        }

        // Soft-delete do produto para não quebrar FK de lotes históricos
        const { error } = await supabaseAdmin
            .from('products')
            .update({ active: false })
            .eq('id', targetProductId);

        if (error) throw error;
        return NextResponse.json({ success: true });
    } catch (err) {
        console.error('Error in DELETE /api/capital/rules:', err);
        return NextResponse.json({ error: 'Falha ao remover produto.' }, { status: 500 });
    }
}
