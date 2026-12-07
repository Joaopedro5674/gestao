import { createClient, SupabaseClient } from '@supabase/supabase-js';

let cachedAdmin: SupabaseClient | null = null;

function resolveAdminClient(): SupabaseClient {
    if (cachedAdmin) return cachedAdmin;

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!url || !serviceRoleKey) {
        throw new Error(
            'Configuração Supabase Admin ausente: defina NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no servidor.'
        );
    }

    cachedAdmin = createClient(url, serviceRoleKey, {
        auth: {
            autoRefreshToken: false,
            persistSession: false,
        },
    });

    return cachedAdmin;
}

/**
 * Instância administrativa (Service Role) inicializada de forma lazy apenas no servidor.
 * Nunca faz fallback para ANON_KEY e não contém URLs hardcoded.
 */
export const supabaseAdmin: SupabaseClient = new Proxy({} as SupabaseClient, {
    get(_target, prop, receiver) {
        if (typeof window !== 'undefined') {
            throw new Error('supabaseAdmin não pode ser acessado no cliente.');
        }
        const client = resolveAdminClient();
        const value = Reflect.get(client, prop, receiver);
        return typeof value === 'function' ? value.bind(client) : value;
    },
});

export function isSupabaseAdminConfigured(): boolean {
    return Boolean(
        (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL) &&
        process.env.SUPABASE_SERVICE_ROLE_KEY
    );
}
