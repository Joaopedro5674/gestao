import type { CapitalSummarySnapshot, CapitalLotSummary, CapitalBankSummary } from '@/types';

export type { CapitalSummarySnapshot, CapitalLotSummary, CapitalBankSummary };

export interface CapitalRuleItem {
    id: string;
    product_id: string;
    indexer_percentage: number;
    tier_cap_limit?: number | null;
    tier_secondary_percentage?: number | null;
    tax_regime: 'STANDARD' | 'NO_IOF' | 'EXEMPT';
    product?: {
        id: string;
        bank_id: string;
        name: string;
        maturity_days?: number | null;
    };
    bank?: {
        id: string;
        name: string;
        brand_color?: string;
    };
}

export interface CapitalBankItem {
    id: string;
    name: string;
    code: string;
    brand_color?: string;
    active: boolean;
}

export interface CapitalWithdrawalHistoryItem {
    id: string;
    lot_id: string;
    withdrawal_date: string;
    amount_requested: number;
    principal_withdrawn: number;
    gross_yield_realized: number;
    iof_paid: number;
    ir_paid: number;
    net_received: number;
    bank_id?: string | null;
    bank_name: string;
    bank_color: string;
    product_name: string;
    deposit_date?: string | null;
}

export interface ConciliationHistoryItem {
    id: string;
    bank_id: string;
    bank_name: string;
    bank_color: string;
    check_date: string;
    user_reported_balance: number;
    engine_calculated_balance: number;
    divergence_cents: number;
    status: 'MATCH' | 'DIVERGENT' | 'ADJUSTED';
    adjustment_notes?: string | null;
    created_at?: string;
}

export interface DailySnapshotHistoryRow {
    date: string;
    net_balance: number;
    gross_balance: number;
    net_yield_day: number;
    iof_accumulated: number;
    ir_accumulated: number;
    cdi_used: number;
    lot_count: number;
}
