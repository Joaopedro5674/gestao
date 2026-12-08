// STRICT SUPABASE & DOMAIN TYPES (v2.5)

export interface Imovel {
    id: string;
    nome: string;
    valor_aluguel: number;
    ativo: boolean;
    dia_pagamento: number; // Day of month (1-31)
    endereco?: string | null;
    telefone?: string | null;
    cliente_nome?: string | null;
    data_inicio_contrato?: string | null; // YYYY-MM-DD
    data_fim_contrato?: string | null;    // YYYY-MM-DD
    observacoes?: string | null;
    valor_mercado?: number | null;        // Para Cap Rate vs CDI
    indice_reajuste?: 'IPCA' | 'IGPM' | 'FIXO' | string | null;
    multa_atraso_pct?: number | null;     // Ex: 2.0 (%)
    juros_mora_dia_pct?: number | null;   // Ex: 0.0333 (%/dia)
    created_at?: string;
    user_id?: string;
}

export interface ImovelPagamento {
    id: string;
    imovel_id: string;
    mes_referencia: string; // YYYY-MM
    status: 'pendente' | 'pago' | 'atrasado';
    pago_em?: string | null; // ISO Timestamp
    valor?: number | null;
    created_at?: string;
    user_id: string;
}

export interface ImovelGasto {
    id: string;
    imovel_id: string;
    mes_ref: string; // YYYY-MM-01 (Strict Date)
    descricao: string;
    valor: number;
    categoria?: string | null;
    created_at?: string;
    user_id?: string;
}

export interface Emprestimo {
    id: string;
    cliente_nome: string;
    valor_emprestado: number;
    juros_mensal: number;
    dias_contratados: number;
    juros_total_contratado: number;
    data_inicio: string; // YYYY-MM-DD
    data_fim: string;    // YYYY-MM-DD
    status: 'ativo' | 'pago';
    data_pagamento?: string | null; // ISO Timestamp
    telefone?: string | null;
    created_at?: string;
    user_id?: string;
    cobranca_mensal?: boolean;
    juros_antecipados?: boolean; // Descontado na hora: lucro retido na origem, cliente devolve o principal no final
    multa_atraso_pct?: number | null;
    juros_mora_dia_pct?: number | null;
    contrato_origem_id?: string | null; // Link para contrato renovado/rolado
    tipo?: 'comum' | 'cartao';
    cartao_senha?: string | null;
    cartao_valor_retirada?: number | null;
    cartao_final_nis?: number | null;
    cartao_quantidade_meses?: number | null;
    numero_cheque?: string | null;
    observacoes?: string | null;
}

export interface EmprestimoMes {
    id: string;
    emprestimo_id: string;
    user_id: string;
    mes_referencia: string; // YYYY-MM
    data_vencimento?: string | null; // YYYY-MM-DD
    valor_juros: number;
    pago: boolean;
    pago_em?: string | null;
    auto_quitado?: boolean; // true se quitado em lote ao finalizar o contrato
    created_at?: string;
}

export interface EmprestimoAmortizacao {
    id: string;
    emprestimo_id: string;
    user_id: string;
    valor_amortizado: number;
    data_amortizacao: string; // YYYY-MM-DD
    observacao?: string | null;
    created_at?: string;
}

export interface CronLog {
    id: string;
    executed_at: string;
    status: 'ok' | 'error' | string;
    source?: string | null;
    type?: string | null;
    message?: string | null;
    created_at?: string;
}

export interface CapitalSummarySnapshot {
    reference_date: string;
    cdi_annual_rate: number;
    cdi_source: string;
    total_principal: number;
    total_gross_balance: number;
    total_net_balance: number;
    total_daily_yield_net: number;
    total_accumulated_yield_net: number;
    total_monthly_yield_net: number;
    total_iof_provisioned: number;
    total_ir_provisioned: number;
    weighted_cdi_pct?: number;
    banks: CapitalBankSummary[];
    lots: CapitalLotSummary[];
}

export interface CapitalBankSummary {
    id: string;
    name: string;
    brand_color?: string;
    principal: number;
    gross_balance: number;
    net_balance: number;
    daily_yield_net: number;
    lot_count: number;
}

export interface CapitalLotSummary {
    lot_id: string;
    bank_id: string;
    bank_name: string;
    bank_color: string;
    product_id: string;
    product_name: string;
    product_rule_version_id: string;
    cdi_multiplier_pct: number;
    tier_cap_limit?: number | null;
    excess_cdi_multiplier_pct?: number | null;
    tax_regime: 'STANDARD' | 'NO_IOF' | 'EXEMPT';
    deposit_date: string;
    initial_principal: number;
    effective_principal: number;
    current_balance: number;
    status: string;
    notes?: string | null;
    calendar_days: number;
    business_days: number;
    gross_balance: number;
    total_gross_yield: number;
    iof_rate_pct: number;
    iof_amount: number;
    ir_rate_pct: number;
    ir_amount: number;
    net_balance: number;
    total_net_yield: number;
    daily_yield_gross: number;
    daily_yield_net: number;
    iof_exempt: boolean;
    days_until_iof_free: number;
    next_ir_rate_pct?: number | null;
    days_until_next_ir_drop?: number | null;
    tax_step_drop_gain?: number;
    maturity_days?: number | null;
    maturity_date?: string | null;
    days_until_maturity?: number | null;
}
