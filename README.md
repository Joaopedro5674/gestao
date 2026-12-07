# Gestão Patrimonial — Obsidian Private Wealth (v2.0)

Plataforma integrada de controle patrimonial em **Dark Mode Sofisticado (Mobile + Desktop)** para gestão de **Imóveis**, **Empréstimos (Comum, Juros Mensais e Cartão/NIS)**, **Capital em Renda Fixa (Core Banking B3/CDI)**, **Calendário de Vencimentos** e **Planilha Contábil**.

## Arquitetura & Módulos

- **Dashboard (`/`)**: Cockpit patrimonial unificado com seletor de competência, resumo real de Imóveis, Empréstimos e Capital, Central de Atenção acionável e exportação Excel/CSV.
- **Imóveis (`/properties`)**: Gestão de contratos ativos/inativos, timeline anual, recebimentos com valor ajustável, estorno e controle completo de gastos por categoria.
- **Empréstimos (`/loans`)**: Motor único (`src/utils/loanEngine.ts`), suporte a Pagamento Único, Juros Mensais (Modelo 2) e Cartão/NIS, reconciliação automática de parcelas na edição e Simulador multi-cenários.
- **Capital (`/capital`)**: Core Banking com fórmula oficial B3/CETIP, série histórica de CDI (`daily_rates`), feriados ANBIMA dinâmicos para qualquer ano, suporte real a resgates parciais com simulação FIFO de IOF/IR, Conciliação server-side e Máquina do Tempo.
- **Calendário (`/calendar`)**: Projeção de aluguéis futuros, parcelas de empréstimos, datas de isenção de IOF no Capital e configuração sincronizada do NIS.
- **Planilha (`/spreadsheet`)**: Consolidação em 3 abas (Aluguéis, Empréstimos, Capital) com filtros por competência/status e exportação `.xlsx` / `.csv` PT-BR (BOM UTF-8 + anti-formula-injection).

## Variáveis de Ambiente

Configure na Vercel / `.env.local`:

```env
NEXT_PUBLIC_SUPABASE_URL=https://seu-projeto.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
SUPABASE_SERVICE_ROLE_KEY=...
N8N_API_KEY=...
CRON_SECRET=...
# Opcional para escopo de automações n8n:
N8N_DEFAULT_USER_ID=...
```

## Banco de Dados (Supabase)

Execute a migration canônica idempotente [20261207_canonical_hardening.sql](supabase/migrations/20261207_canonical_hardening.sql) no SQL Editor do Supabase para aplicar índices, colunas novas (`data_vencimento`, `data_inicio_contrato`, `observacoes`), view `dashboard_lucro_mensal` com `security_invoker = true` e políticas RLS completas.

## Desenvolvimento

```bash
npm install
npm run dev
npm run build
```
