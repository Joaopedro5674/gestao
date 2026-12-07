// Re-exportação limpa do motor unificado para preservar compatibilidade de imports
export {
    DEFAULT_NIS_DAYS,
    getNisPayDay,
    calcularVencimentoCartao,
    calcularFinanceiroCartao,
    calcularFinanceiroComum,
    calcularCronogramaCartao,
    calcularCronogramaComumMensal,
    gerarCronogramaParcelas,
    calcularVencimentoParcela,
    getLoanStatusSummary,
} from './loanEngine';
export type { GeneratedInstallment, LoanStatusSummary } from './loanEngine';
