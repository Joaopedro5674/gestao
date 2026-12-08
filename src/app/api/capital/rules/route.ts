import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireAuthenticatedUser } from '@/lib/apiAuth';
import { TaxEngine } from '@/engine/taxEngine';
import { getTodayBRT } from '@/utils/dateBrt';
import type { TaxRulesConfig } from '@/engine/types';

const FULL_IOF_TABLE: Record<number, number> = {
    1: 96, 2: 93, 3: 90, 4: 86, 5: 83,
    6: 80, 7: 76, 8: 73, 9: 70, 10: 66,
    11: 63, 12: 60, 13: 56, 14: 53, 15: 50,
    16: 46, 17: 43, 18: 40, 19: 36, 20: 33,
    21: 30, 22: 26, 23: 23, 24: 20, 25: 16,
    26: 13, 27: 10, 28: 6, 29: 3, 30: 0,
};

const FULL_IR_TABLE = [
    { max_days: 180, rate: 22.5 },
    { max_days: 360, rate: 20.0 },
    { max_days: 720, rate: 17.5 },
    { max_days: 999999, rate: 15.0 },
];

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
        if (taxRes.error) throw taxRes.error;

        const banks = banksRes.data || [];
        const banksMap = new Map(banks.map((b) => [b.id, b]));
        const products = (productsRes.data || []).filter((p) => banksMap.has(p.bank_id));
        const productsMap = new Map(products.map((p) => [p.id, p]));
        const taxConfigs = (taxRes.data || []) as TaxRulesConfig[];
        const taxMap = new Map(taxConfigs.map((t) => [t.id, t]));

        // Retorna apenas a versão mais recente ativa de cada produto (evita duplicatas nos dropdowns)
        const seenProducts = new Set<string>();
        const rules = [];
        for (const v of versionsRes.data || []) {
            if (!productsMap.has(v.product_id) || seenProducts.has(v.product_id)) continue;
            seenProducts.add(v.product_id);
            const product = productsMap.get(v.product_id)!;
            const bank = banksMap.get(product.bank_id);
            const taxConfig = taxMap.get(v.tax_rule_id);
            rules.push({
                ...v,
                product,
                bank,
                tax_rules_config: taxConfig || null,
                tax_regime: TaxEngine.resolveTaxRegime(taxConfig),
            });
        }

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

async function resolveTaxRuleId(regime: string): Promise<string> {
    const { data: configs, error } = await supabaseAdmin.from('tax_rules_config').select('*');
    if (error) throw error;
    const list = (configs || []) as TaxRulesConfig[];

    const normalized = String(regime || 'STANDARD').toUpperCase();
    for (const cfg of list) {
        if (TaxEngine.resolveTaxRegime(cfg) === normalized) {
            return cfg.id;
        }
    }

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

    const { data: created, error: insErr } = await supabaseAdmin
        .from('tax_rules_config')
        .insert({
            code: newCode,
            name: newName,
            is_exempt: normalized === 'EXEMPT',
            iof_table_json: normalized === 'STANDARD' ? FULL_IOF_TABLE : {},
            ir_table_json: normalized === 'EXEMPT' ? [] : FULL_IR_TABLE,
        })
        .select('id')
        .single();

    if (insErr || !created?.id) {
        // Caso tenha dado conflito concorrente pelo code, re-consulta especificamente pelo code
        const { data: retry } = await supabaseAdmin
            .from('tax_rules_config')
            .select('id')
            .eq('code', newCode)
            .maybeSingle();
        if (retry?.id) return retry.id;
        throw new Error(`Falha ao resolver regime tributário ${normalized}.`);
    }

    return created.id;
}

export async function POST(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const body = await request.json();
        const bankId = String(body.bank_id || '').trim();
        const productName = String(body.product_name || body.name || '').trim();
        const indexerPercentage = Number(body.indexer_percentage ?? body.cdi_multiplier ?? 100);
        const tierCapLimit =
            body.tier_cap_limit !== null && body.tier_cap_limit !== undefined && body.tier_cap_limit !== ''
                ? Number(body.tier_cap_limit)
                : null;
        const tierSecondaryPercentage =
            body.tier_secondary_percentage !== null &&
            body.tier_secondary_percentage !== undefined &&
            body.tier_secondary_percentage !== ''
                ? Number(body.tier_secondary_percentage)
                : null;
        const taxRegime = String(body.tax_regime || 'STANDARD').toUpperCase();
        const maturityDays =
            body.maturity_days !== null && body.maturity_days !== undefined && body.maturity_days !== ''
                ? Math.floor(Number(body.maturity_days))
                : null;

        if (!bankId || !productName) {
            return NextResponse.json({ error: 'Banco e nome do produto são obrigatórios.' }, { status: 400 });
        }
        if (maturityDays !== null && (!Number.isFinite(maturityDays) || maturityDays < 1 || maturityDays > 7300)) {
            return NextResponse.json({ error: 'Prazo de vencimento inválido (1 a 7300 dias).' }, { status: 400 });
        }
        if (!Number.isFinite(indexerPercentage) || indexerPercentage <= 0 || indexerPercentage > 500) {
            return NextResponse.json({ error: 'Percentual do CDI inválido.' }, { status: 400 });
        }
        if (tierCapLimit !== null && (!Number.isFinite(tierCapLimit) || tierCapLimit < 0)) {
            return NextResponse.json({ error: 'Teto de faixa inválido.' }, { status: 400 });
        }
        if (
            tierSecondaryPercentage !== null &&
            (!Number.isFinite(tierSecondaryPercentage) || tierSecondaryPercentage < 0 || tierSecondaryPercentage > 500)
        ) {
            return NextResponse.json({ error: 'Percentual CDI excedente inválido.' }, { status: 400 });
        }

        const taxRuleId = await resolveTaxRuleId(taxRegime);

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
                ...(maturityDays !== null ? { maturity_days: maturityDays } : {}),
            })
            .select()
            .single();

        if (prodErr) throw prodErr;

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
                    tierCapLimit && tierCapLimit > 0 ? (tierSecondaryPercentage ?? 100) : null,
            })
            .select()
            .single();

        if (ruleErr) {
            await supabaseAdmin.from('products').delete().eq('id', product.id);
            throw ruleErr;
        }

        return NextResponse.json({ product, rule: ruleVersion }, { status: 201 });
    } catch (err) {
        console.error('Error in POST /api/capital/rules:', err);
        return NextResponse.json({ error: 'Falha ao cadastrar produto/regra.' }, { status: 500 });
    }
}

/**
 * Edita nome do produto e cria nova versão da regra (version_number + 1) preservando histórico de lotes antigos.
 */
export async function PUT(request: Request) {
    const auth = await requireAuthenticatedUser(request);
    if (auth.errorResponse) return auth.errorResponse;

    try {
        const body = await request.json();
        const productId = String(body.product_id || '').trim();
        const productName = String(body.product_name || '').trim();
        const indexerPercentage = Number(body.indexer_percentage ?? 100);
        const tierCapLimit =
            body.tier_cap_limit !== null && body.tier_cap_limit !== undefined && body.tier_cap_limit !== ''
                ? Number(body.tier_cap_limit)
                : null;
        const tierSecondaryPercentage =
            body.tier_secondary_percentage !== null &&
            body.tier_secondary_percentage !== undefined &&
            body.tier_secondary_percentage !== ''
                ? Number(body.tier_secondary_percentage)
                : null;
        const taxRegime = String(body.tax_regime || 'STANDARD').toUpperCase();
        const hasMaturityField = Object.prototype.hasOwnProperty.call(body, 'maturity_days');
        const maturityDays =
            hasMaturityField &&
            body.maturity_days !== null &&
            body.maturity_days !== undefined &&
            body.maturity_days !== ''
                ? Math.floor(Number(body.maturity_days))
                : null;

        if (!productId || !productName) {
            return NextResponse.json({ error: 'ID e nome do produto são obrigatórios.' }, { status: 400 });
        }
        if (maturityDays !== null && (!Number.isFinite(maturityDays) || maturityDays < 1 || maturityDays > 7300)) {
            return NextResponse.json({ error: 'Prazo de vencimento inválido (1 a 7300 dias).' }, { status: 400 });
        }
        if (!Number.isFinite(indexerPercentage) || indexerPercentage <= 0 || indexerPercentage > 500) {
            return NextResponse.json({ error: 'Percentual do CDI inválido.' }, { status: 400 });
        }

        const productUpdatePayload: Record<string, unknown> = { name: productName };
        if (hasMaturityField) {
            productUpdatePayload.maturity_days = maturityDays;
        }
        const { error: prodErr } = await supabaseAdmin
            .from('products')
            .update(productUpdatePayload)
            .eq('id', productId);
        if (prodErr) throw prodErr;

        const { data: latestVer } = await supabaseAdmin
            .from('product_rule_versions')
            .select('version_number')
            .eq('product_id', productId)
            .order('version_number', { ascending: false })
            .limit(1)
            .maybeSingle();

        const nextVersion = (Number(latestVer?.version_number) || 0) + 1;
        const taxRuleId = await resolveTaxRuleId(taxRegime);

        const { data: ruleVersion, error: ruleErr } = await supabaseAdmin
            .from('product_rule_versions')
            .insert({
                product_id: productId,
                version_number: nextVersion,
                valid_from: getTodayBRT(),
                indexer_code: 'CDI',
                indexer_percentage: indexerPercentage,
                day_count_convention: 'BUSINESS_252',
                tax_rule_id: taxRuleId,
                allows_partial_withdrawals: true,
                rounding_mode: 'HALF_EVEN',
                tier_cap_limit: tierCapLimit && tierCapLimit > 0 ? tierCapLimit : null,
                tier_secondary_percentage:
                    tierCapLimit && tierCapLimit > 0 ? (tierSecondaryPercentage ?? 100) : null,
            })
            .select()
            .single();

        if (ruleErr) throw ruleErr;
        return NextResponse.json({ success: true, rule: ruleVersion });
    } catch (err) {
        console.error('Error in PUT /api/capital/rules:', err);
        return NextResponse.json({ error: 'Falha ao atualizar produto/regra.' }, { status: 500 });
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
