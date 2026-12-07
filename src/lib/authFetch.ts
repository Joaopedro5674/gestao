'use client';

import { supabase } from './supabaseClient';

/**
 * Wrapper de fetch que injeta automaticamente o Bearer JWT da sessão Supabase atual.
 * Garante autenticação server-side real em todas as chamadas internas (/api/capital/*, /api/cron/*).
 */
export async function authFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
    const { data: { session } } = await supabase.auth.getSession();
    const headers = new Headers(init.headers || {});

    if (session?.access_token) {
        headers.set('Authorization', `Bearer ${session.access_token}`);
    }

    if (init.body && !headers.has('Content-Type') && typeof init.body === 'string') {
        headers.set('Content-Type', 'application/json');
    }

    return fetch(input, {
        ...init,
        headers,
    });
}
